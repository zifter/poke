## Context

Recognition runs on the phone offline, in vanilla JS, without libraries. The index must stay small:
it is part of the PWA offline shell. Right now `phash.json` is 1.1 MB for 20,959 cards.

## Decisions

- **A linear descriptor + LDA instead of a neural network.** Features: a grid of mean colors of the rectified card.
  Brightness is normalized per card: this removes exposure and contrast. Chroma r/g is divided by the channel sum.
  LDA whitens the spread between distorted copies of one card and keeps the directions along which
  cards differ. Training on a CPU takes minutes, no GPU needed. In JS it is one 336×32 matrix
  multiplication and a full scan of 21k × 32 int8.
- **Only the top of the card (60% of the height).** On validation, the whole card and the top gave the same accuracy.
  On real photos the bottom is often cut off by the frame or the pocket and shines with reverse-holo foil. The index is smaller.
- **dHash scale.** The distance is calibrated so that the median of same cards → 40, of different cards → 128. Then the mix
  0.3·dHash + 0.7·descriptor is compatible with the `VIS` thresholds, and the weight was tuned on the validation split
  (0.3 / 0.5 / 0.7 / 1.0).
- **No leakage.** The split goes by groups of identical artwork (dHash ≤ 12, union-find): reprints
  are entirely in one part. Training uses only train, weight and variant tuning uses val, test is the final measurement.
  Real photos are not used for training.
- **Protecting a confident dHash.** On a real photo (sv9-150 in a binder pocket) the descriptor overrode a correct
  confident dHash. The rule "a confident dHash is not overridden" does not reduce accuracy on validation and speeds up parsing.

## Risks

- Synthetic data is not real photos: there are only 10 labeled real photos so far. Each "Add" with sending enabled
  grows the set (`tools/pull_photos.py`). Decisions should be rechecked on real photos as they accumulate.
- New sets: until `make phash` is rebuilt, they are in no index — as before.
