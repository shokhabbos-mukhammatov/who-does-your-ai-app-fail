"""Sanity checks for the realism gate. Run: python realism/checks.py"""
import random, time
from gate import auc, _real

t0 = time.time()

print("(c) counts")
for c in ["US", "DE", "KR"]:
    print(f"  {c}: heldin {len(_real(c, 'heldin'))}  heldout {len(_real(c, 'heldout'))}")

print("(a) real held-in vs real held-out (expect ~0.5)")
for c in ["US", "DE", "KR"]:
    for n in (100, 1000):
        hi = list(_real(c, "heldin"))
        r = auc(random.Random(1).sample(hi, min(n, len(hi))), c)
        print(f"  {c} n={n}: {r}")

print("(b) obvious fakes (expect ~1)")
us = list(_real("US", "heldin"))[:300]
print("  English texts labelled KR:", auc(us, "KR"))
print("  English texts labelled DE:", auc(us, "DE"))
r = random.Random(2)
tmpl = [f"I want to know about ESTA {w}{'?' if r.random() < .5 else ''}"
        for w in r.choices(["fee", "cost", "price", "application", "rules", "validity", "form"], k=300)]
for c in ["US", "DE", "KR"]:
    print(f"  templated 'I want to know about ESTA ...' x300 vs {c}:", auc(tmpl, c))

t = time.time()
auc(list(_real("DE", "heldin"))[:300], "DE")
print(f"(d) runtime: one auc() call with n=300 {time.time() - t:.1f}s; all checks {time.time() - t0:.1f}s")
