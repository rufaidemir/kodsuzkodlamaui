"""Model ve eğitim ayarları (tek yerde, hardcode dağıtmadan)."""

from dataclasses import dataclass


@dataclass
class GPTConfig:
    vocab_size: int = 16000     # BPE tokenizer ile eşleşmeli
    block_size: int = 256       # bağlam uzunluğu (token)
    n_layer: int = 6
    n_head: int = 6
    n_embd: int = 384
    dropout: float = 0.0
    bias: bool = False          # Linear/LayerNorm bias'ı (nanoGPT: False daha iyi + hızlı)


@dataclass
class TrainConfig:
    # yollar
    data_dir: str = "data"
    out_dir: str = "checkpoints"
    tokenizer_path: str = "tokenizer.json"
    log_path: str = "checkpoints/metrics.jsonl"

    # optimizasyon
    batch_size: int = 32
    grad_accum: int = 4          # efektif batch = batch_size * grad_accum
    max_iters: int = 5000
    eval_interval: int = 250
    eval_iters: int = 100        # val loss tahmini için kaç batch
    log_interval: int = 10
    generate_interval: int = 500 # eğitim sırasında örnek üretim

    learning_rate: float = 6e-4
    min_lr: float = 6e-5
    warmup_iters: int = 200
    lr_decay_iters: int = 5000   # genelde max_iters ile aynı
    weight_decay: float = 0.1
    beta1: float = 0.9
    beta2: float = 0.95
    grad_clip: float = 1.0

    # sistem
    device: str = "cuda"
    dtype: str = "bfloat16"      # RTX 4070 bf16 destekli
    seed: int = 1337
    compile: bool = False        # torch.compile Windows'ta kırılgan → kapalı
