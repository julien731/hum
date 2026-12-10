---
id: shopping-list
key: SL
title: Shopping list from recipes
status: approved
---

# Shopping list from recipes

## Problem

Cooks pick a few recipes for the week, then copy ingredients onto a list by hand, adding up
quantities as they go.

## Business rules

- **BR-1. Quantities add up.** The same ingredient from two recipes appears once, with the quantities added when their units match.
- **BR-2. The list belongs to one person.** Nobody else sees or edits it.

## Acceptance criteria

- **AC-1.** Choosing recipes builds a list with every ingredient they need.
- **AC-2.** Ticking an item keeps it on the list, crossed out, until the list is cleared.

## Open questions

- **OQ-1. Can a list be shared with a household?** Answered: not in this feature.
- **OQ-2. Do we convert between units, such as grams and ounces?**
