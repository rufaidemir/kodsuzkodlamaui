"""
DimagModel için eğitim sınıfı. Rastgele başlayan ağırlıkları, "bir sonraki token'ı tahmin et" görevi ile eğitir:

  her adımda: rastgele bir batch (x = token'lar, y = x'in bir kaydırılmışı) → logits = model(x) → kayıp = cross_entropy(logits, y)
              → geri yayılım → AdamW adımı → gradyanları sıfırla

Çalışırken önce model/veri özetini, sonra adım adım bir tablo (kayıp, hareketli ortalama, hız, kalan süre) ve değerlendirme satırlarını (perplexity dahil)
yazdırır; bitince özet verir ve kayıp / perplexity grafiklerini gösterir (plot()).

Eğitim ağırlıkları kendiliğinden diske yazmaz: kaydetmek için save() çağrılır (ya da komut satırında --kaydet verilir / bitişte sorulan soruya "e" denir).

Tek başına çalıştırma (veri: data/train.bin, data/val.bin; token id'leri tokenizer.json ile üretilmiş uint16 dosyalar):
  python -m dimag.dimagtrainer                                   # eğitir, bitince "kaydedilsin mi?" diye sorar
  python -m dimag.dimagtrainer --max_iters 500 --kaydet checkpoints/dimag.pt   # eğitir ve sorusuz kaydeder
"""

import math
import os
import sys
import time
from typing import Callable, List, Optional

import torch
import torch.nn.functional as F

from .data import get_batch, load_bin
from .dimagmodel import DimagModel

DEFAULT_SAVE_PATH = "checkpoints/dimag.pt"


def _fmt_time(seconds: float) -> str:
    m, s = divmod(int(seconds), 60)
    return f"{m // 60}s {m % 60:02d}dk" if m >= 60 else f"{m}dk {s:02d}sn" if m else f"{s}sn"


class DimagTrainer:
    def __init__(self, model: DimagModel, train_data, val_data=None, block_size: int = 64, batch_size: int = 32, learning_rate: float = 3e-4,
                 weight_decay: float = 0.01, grad_clip: float = 1.0, device: str = "cpu", seed: int = 1337, model_args: Optional[dict] = None,
                 log: Callable[[str], None] = print):
        if block_size > model.context_length:
            raise ValueError(f"block_size ({block_size}) modelin context_length'ini ({model.context_length}) aşamaz")
        torch.manual_seed(seed)
        self.model = model.to(device)
        self.train_data, self.val_data = train_data, val_data
        self.block_size, self.batch_size, self.grad_clip, self.device = block_size, batch_size, grad_clip, device
        self.model_args = model_args       # modeli yeniden kurmak için (save'e yazılır)
        self.log = log                     # log satırlarının gideceği yer (varsayılan: ekrana yazdır; arayüz kartı canlı göstermek için kendi işlevini verir)
        self.optimizer = torch.optim.AdamW(self.model.parameters(), lr=learning_rate, weight_decay=weight_decay)
        self.iter = 0
        self.history: List[dict] = []
        self.n_params = sum(p.numel() for p in self.model.parameters())

    def loss_on(self, data) -> torch.Tensor:
        """Rastgele bir batch üzerinde sonraki-token kaybı."""
        x, y = get_batch(data, self.block_size, self.batch_size, self.device)
        logits = self.model(x)                                                     # [B, T, vocab]
        return F.cross_entropy(logits.reshape(-1, logits.shape[-1]), y.reshape(-1))

    @torch.no_grad()
    def evaluate(self, eval_iters: int = 20) -> dict:
        """Eğitim ve doğrulama verisinde ortalama kayıp (dropout kapalı, ağırlıklar değişmez)."""
        was_training = self.model.training
        self.model.eval()
        out = {}
        for name, data in (("train", self.train_data), ("val", self.val_data)):
            if data is not None:
                out[name] = sum(float(self.loss_on(data)) for _ in range(eval_iters)) / eval_iters
        self.model.train(was_training)
        return out

    def train(self, max_iters: int, log_interval: int = 10, eval_interval: int = 100, eval_iters: int = 20) -> List[dict]:
        """max_iters adım eğitir; her log_interval adımda tablo satırı, her eval_interval adımda (ve son adımda) doğrulama satırı yazdırır. Kayıt listesini döner."""
        lr = self.optimizer.param_groups[0]["lr"]
        tokens_per_step = self.batch_size * self.block_size
        self._header(max_iters, tokens_per_step, lr)
        self.model.train()
        t_start = t_last = time.time()
        for i in range(max_iters):
            loss = self.loss_on(self.train_data)
            loss.backward()
            gnorm = float(torch.nn.utils.clip_grad_norm_(self.model.parameters(), self.grad_clip if self.grad_clip > 0 else float("inf")))   # patlayan gradyanı sınırlar; normu loga yazılır
            self.optimizer.step()
            self.optimizer.zero_grad(set_to_none=True)
            self.iter += 1
            rec = {"step": self.iter, "train_loss": float(loss), "grad_norm": gnorm, "epoch": self.iter * tokens_per_step / max(len(self.train_data), 1)}   # epoch: görülen token / eğitim verisindeki token
            self.history.append(rec)
            if self.iter % log_interval == 0 or i == max_iters - 1:
                now = time.time()
                rec["tokens_per_sec"] = log_interval * tokens_per_step / max(now - t_last, 1e-9) if self.iter % log_interval == 0 else None
                t_last = now
                recent = [r["train_loss"] for r in self.history[-log_interval:]]
                elapsed = now - t_start
                eta = elapsed / (i + 1) * (max_iters - i - 1)
                tps = f"{rec['tokens_per_sec']:>10,.0f}" if rec["tokens_per_sec"] else f"{'-':>10}"
                self.log(f"{self.iter:>7} │ {rec['epoch']:>6.3f} │ {rec['train_loss']:>7.4f} │ {sum(recent) / len(recent):>8.4f} │ {gnorm:>7.3f} │ {tps} │ {_fmt_time(elapsed):>8} │ {_fmt_time(eta):>8}")
            if self.iter % eval_interval == 0 or i == max_iters - 1:
                rec.update({f"{k}_eval": v for k, v in self.evaluate(eval_iters).items()})
                self.log("        ▸ değerlendirme  " + "   ".join(f"{k} {rec[f'{k}_eval']:.4f} (ppl {math.exp(min(rec[f'{k}_eval'], 20)):,.1f})" for k in ("train", "val") if f"{k}_eval" in rec))
                t_last = time.time()                                       # değerlendirme süresi hız ölçümüne girmesin
        self._summary(time.time() - t_start, tokens_per_step)
        return self.history

    def _header(self, max_iters: int, tokens_per_step: int, lr: float) -> None:
        m = self.model
        n = lambda d: f"{len(d):,}" if d is not None else "-"
        per_epoch = len(self.train_data) / tokens_per_step                   # bir epoch (verinin tamamı bir kez) kaç adım
        self.log("═" * 86)
        self.log(f" DimagTrainer · {self.n_params:,} parametre · aygıt {self.device}")
        self.log(f" model   : vocab {m.vocab_size:,} · bağlam {m.context_length} · {type(m).__name__}")
        self.log(f" veri    : train {n(self.train_data)} · val {n(self.val_data)} token")
        self.log(f" eğitim  : {max_iters:,} adım · batch {self.batch_size} × blok {self.block_size} = {tokens_per_step:,} token/adım · AdamW lr {lr:g}")
        self.log(f" epoch   : 1 epoch ≈ {per_epoch:,.1f} adım · bu eğitim ≈ {max_iters / max(per_epoch, 1e-9):.3f} epoch")
        self.log(f" başlangıç kaybı ≈ ln(vocab) = {math.log(m.vocab_size):.3f} (rastgele tahmin)")
        self.log("─" * 86)
        self.log(f"{'adım':>7} │ {'epoch':>6} │ {'kayıp':>7} │ {'ortalama':>8} │ {'gradyan':>7} │ {'token/sn':>10} │ {'geçen':>8} │ {'kalan':>8}")
        self.log("─" * 86)

    def _summary(self, seconds: float, tokens_per_step: int) -> None:
        losses = [r["train_loss"] for r in self.history]
        vals = [r["val_eval"] for r in self.history if "val_eval" in r]
        k = max(1, min(10, len(losses) // 5))
        self.log("─" * 86)
        self.log(f" bitti: {len(losses):,} adım · {len(losses) * tokens_per_step:,} token · {self.history[-1]['epoch']:.3f} epoch · {_fmt_time(seconds)}")
        self.log(f" kayıp : ilk {k} adım ort. {sum(losses[:k]) / k:.4f} → son {k} adım ort. {sum(losses[-k:]) / k:.4f}")
        if vals:
            self.log(f" val   : ilk {vals[0]:.4f} → son {vals[-1]:.4f} · en iyi {min(vals):.4f} (ppl {math.exp(min(min(vals), 20)):,.1f})")
        self.log("═" * 86)

    def plot(self, path: Optional[str] = None, show: bool = True):
        """Kayıp (ham + hareketli ortalama + değerlendirme noktaları) ve perplexity grafiği. path verilirse PNG yazar; show ise pencerede gösterir (kapanana dek bekler)."""
        if not self.history:
            raise ValueError("henüz eğitim yok: önce train() çalıştır")
        import matplotlib
        if not show:
            matplotlib.use("Agg")
        import matplotlib.pyplot as plt
        steps = [r["step"] for r in self.history]
        loss = [r["train_loss"] for r in self.history]
        w = max(1, len(loss) // 20)
        smooth = [sum(loss[max(0, i - w + 1):i + 1]) / len(loss[max(0, i - w + 1):i + 1]) for i in range(len(loss))]   # son w adımın ortalaması
        ev = {k: [(r["step"], r[f"{k}_eval"]) for r in self.history if f"{k}_eval" in r] for k in ("train", "val")}
        colors = {"train": "#2f9e44", "val": "#e8590c"}
        fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12, 4.5))
        ax1.plot(steps, loss, color="#adb5bd", lw=0.8, label="adım kaybı")
        ax1.plot(steps, smooth, color="#1c7ed6", lw=2, label=f"hareketli ortalama ({w})")
        for k in ("train", "val"):
            if ev[k]:
                ax1.plot([x for x, _ in ev[k]], [v for _, v in ev[k]], "o-", color=colors[k], lw=1.5, label=f"{k} (değerlendirme)")
                ax2.plot([x for x, _ in ev[k]], [math.exp(min(v, 20)) for _, v in ev[k]], "o-", color=colors[k], lw=1.5, label=k)
        ax1.axhline(math.log(self.model.vocab_size), color="#868e96", ls="--", lw=1, label="rastgele tahmin ln(vocab)")
        ax1.set(title="Kayıp (cross-entropy)", xlabel="adım", ylabel="kayıp")
        ax1.legend()
        ax1.grid(alpha=0.3)
        ax2.set(title="Perplexity (e^kayıp)", xlabel="adım", ylabel="perplexity")
        ax2.set_yscale("log")
        ax2.grid(alpha=0.3, which="both")
        if ax2.get_legend_handles_labels()[0]:
            ax2.legend()
        fig.suptitle(f"DimagTrainer · {self.n_params:,} parametre · {self.iter:,} adım")
        fig.tight_layout()
        if path:
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
            fig.savefig(path, dpi=120)
        if show:
            plt.show()
        plt.close(fig)
        return path

    def save(self, path: str = DEFAULT_SAVE_PATH, extra: Optional[dict] = None) -> str:
        """Ağırlıkları (ve modeli yeniden kurmak için ayarları) path'e yazar; var olan dosyanın üstüne yazar. extra: dosyaya eklenen üst bilgi (ad, kart satırları…). Yazılan yolu döner."""
        os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
        last_val = next((r["val_eval"] for r in reversed(self.history) if "val_eval" in r), None)
        torch.save({"model": self.model.state_dict(), "model_args": self.model_args, "iter": self.iter, "val_loss": last_val, **(extra or {})}, path)
        return path

    @staticmethod
    def load_model(path: str, device: str = "cpu") -> DimagModel:
        """save() ile yazılan dosyadan eğitilmiş modeli kurar (model_args kayıtlıysa)."""
        ckpt = torch.load(path, map_location=device)
        if not ckpt.get("model_args"):
            raise ValueError("dosyada model_args yok: modeli kendin kurup state_dict'i yükle")
        model = DimagModel(**ckpt["model_args"], device=device)
        model.load_state_dict(ckpt["model"])
        return model.eval()


def main(argv: Optional[List[str]] = None, ask: Optional[Callable[[str], str]] = None) -> Optional[str]:
    """Komut satırı girişi: veriyi yükler, modeli kurar, eğitir; kullanıcı isterse kaydeder. Kaydedilen yolu (ya da None) döner."""
    import argparse
    p = argparse.ArgumentParser(description="DimagModel eğitimi")
    p.add_argument("--data_dir", default="data")
    p.add_argument("--tokenizer", default="tokenizer.json", help="vocab_size buradan okunur (--vocab_size verilmezse)")
    p.add_argument("--vocab_size", type=int)
    p.add_argument("--n_embd", type=int, default=128)
    p.add_argument("--n_head", type=int, default=4)
    p.add_argument("--block_size", type=int, default=64)
    p.add_argument("--batch_size", type=int, default=32)
    p.add_argument("--max_iters", type=int, default=200)
    p.add_argument("--lr", type=float, default=3e-4)
    p.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    p.add_argument("--grafik_yok", action="store_true", help="eğitim bitince grafik penceresini açma")
    p.add_argument("--grafik_kaydet", metavar="YOL", help="grafiği PNG olarak da yaz")
    p.add_argument("--kaydet", nargs="?", const=DEFAULT_SAVE_PATH, metavar="YOL", help=f"bitince ağırlıkları sorusuz kaydet (yol verilmezse {DEFAULT_SAVE_PATH})")
    a = p.parse_args(argv)

    vocab = a.vocab_size
    if vocab is None:
        from .tokenizer import load_bpe
        vocab = load_bpe(a.tokenizer).get_vocab_size()
    model_args = {"vocab_size": vocab, "n_embd": a.n_embd, "n_head": a.n_head, "context_length": a.block_size}
    train_data, val_data = load_bin(os.path.join(a.data_dir, "train.bin")), load_bin(os.path.join(a.data_dir, "val.bin"))
    print(f"veri: train {len(train_data):,} | val {len(val_data):,} token; model: vocab {vocab}, n_embd {a.n_embd}, n_head {a.n_head}; aygıt {a.device}")
    trainer = DimagTrainer(DimagModel(**model_args), train_data, val_data, block_size=a.block_size, batch_size=a.batch_size, learning_rate=a.lr,
                           device=a.device, model_args=model_args)
    trainer.train(a.max_iters)
    if a.grafik_kaydet or not a.grafik_yok:
        trainer.plot(path=a.grafik_kaydet, show=not a.grafik_yok)

    path = a.kaydet
    if path is None:                                                     # bayrak yok: soru sor (etkileşimli değilse sorma, kaydetme)
        ask = ask or (input if sys.stdin is not None and sys.stdin.isatty() else None)
        try:
            if ask is not None and ask(f"Ağırlıklar kaydedilsin mi? ({DEFAULT_SAVE_PATH}) [e/H] ").strip().lower() in ("e", "evet", "y", "yes", "kaydet"):
                path = DEFAULT_SAVE_PATH
        except EOFError:                                                 # girdi akışı kapalı (ör. arka plan çalıştırma): cevap yok = kaydetme
            pass
    if path is None:
        print("Ağırlıklar kaydedilmedi (kaydetmek için --kaydet YOL).")
        return None
    print(f"Ağırlıklar kaydedildi: {trainer.save(path)}")
    return path


if __name__ == "__main__":
    main()
