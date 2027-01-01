"""Ölçüm kodunun kendi testi: olasılıkları elle hesaplanabilen oyuncak bir modelle (python -m pytest model_test)."""

import math

import pytest
import torch

from model_test import tasks
from model_test.scoring import Scorer

VOCAB = "\nabc "


def encode(s):
    return [VOCAB.index(c) for c in s]


class Bigram(torch.nn.Module):
    """Sonraki token yalnız bir öncekine bağlı: logits = table[önceki]. 'a'dan sonra 'b' %90."""
    def __init__(self, context_length=8):
        super().__init__()
        self.context_length = context_length
        t = torch.zeros(len(VOCAB), len(VOCAB))
        t[encode("a")[0]] = torch.log(torch.tensor([0.025, 0.025, 0.9, 0.025, 0.025]))
        self.table = torch.nn.Parameter(t)

    def forward(self, ids):
        return self.table[ids]


U = math.log(1 / len(VOCAB))     # tekdüze satırın log-olasılığı


def test_score_matches_hand_computation():
    s = Scorer(Bigram(), encode)
    lp, n = s.score("ab")                                  # p(a|\n) = 1/5, p(b|a) = 0.9
    assert n == 2 and lp == pytest.approx(U + math.log(0.9), abs=1e-5)
    lp, n = s.score("b", context="a")                      # yalnız devam puanlanır
    assert n == 1 and lp == pytest.approx(math.log(0.9), abs=1e-5)


def test_long_text_is_cut_from_the_left_and_counted():
    s = Scorer(Bigram(context_length=4), encode)
    lp, n = s.score("b", context="ccccccca")               # kırpılsa da son bağlam token'ı ('a') kalır
    assert s.truncated == 1 and n == 1 and lp == pytest.approx(math.log(0.9), abs=1e-5)


def test_perplexity_of_uniform_rows_is_vocab_size():
    r = Scorer(Bigram(context_length=4), encode).perplexity("cc cc cc cc c")     # 'a' yok: bütün satırlar tekdüze
    assert r["tokens"] == 13 and r["perplexity"] == pytest.approx(len(VOCAB), rel=1e-4)
    assert r["bits_per_byte"] == pytest.approx(math.log2(len(VOCAB)), rel=1e-4)


def test_minimal_pairs_and_multiple_choice(tmp_path):
    (tmp_path / "x.csv").write_text("good_sentence;bad_sentence;phenomenon\nab;ac;p1\nac;ab;p1\nab;ab;p1\nab;a ;p2\n", encoding="utf-8")
    r = tasks.minimal_pairs(Scorer(Bigram(), encode), str(tmp_path))
    assert r["groups"] == {"x": 2 / 3} and r["n"] == 3 and r["skipped_identical"] == 1
    assert r["length_baseline"] == 0.5                     # üç çiftte de token sayıları eşit
    items = [{"context": "a", "options": ["c", "b", "a"], "answer": 0}, {"context": "a", "options": ["b", "c"], "answer": 1}]
    model = Bigram()
    with torch.no_grad():                                  # boşluktan sonra 'b' ve 'c' olası olsun: " b" ve " c" seçenekleri ayrışsın
        model.table[encode(" ")[0]] = torch.log(torch.tensor([0.05, 0.05, 0.6, 0.25, 0.05]))
    r = tasks.multiple_choice(Scorer(model, encode), items)
    assert r["n"] == 2 and r["accuracy"] == 0.0 and r["chance"] == pytest.approx((1 / 3 + 1 / 2) / 2)
