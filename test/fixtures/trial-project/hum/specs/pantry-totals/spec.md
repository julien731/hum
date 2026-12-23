---
key: PT
title: Totals of what the pantry holds
status: approved
---

# Totals of what the pantry holds

## Problem

A cook notes what goes into the pantry as it arrives: a kilogram of flour one day, 250 grams the
next. To know whether there is enough for a recipe, they add the notes up by hand.

## Business rules

- **BR-1. A total is in grams.** Whatever units the notes use, the total is one number of grams.
- **BR-2. A note that can't be read stops the total.** A wrong total is worse than none.

## Acceptance criteria

- **AC-1.** The total of several notes of one ingredient is their sum in grams.
- **AC-2.** A note in a unit the pantry doesn't know is refused, and the refusal names the unit.
