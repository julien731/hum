# A plan for the item

Write this plan before you change any file, and keep it where you can see it: in your own notes, not in the repository. It is short on purpose. Fill each part from the brief and from the code you have read.

```
Item: <ID and title>

What exists
- <file or module>: <what it does today that this item builds on or changes>

Criteria
- <criterion ID>: <the change that meets it>
  shown by: <the test, command or screen that will prove it>

Files
- <path>: <new | changed> for <which criterion>

Shared files
- <path and its rule from the brief, or "none">

Not in this item
- <what you noticed and will file with `hum report` instead of doing>

Unknowns
- <what the brief doesn't say and the code doesn't settle>
```

A criterion with nothing after "shown by" isn't planned yet. An entry under "Unknowns" that changes what you would build is a question for a person: ask it with `hum item block` before building around it.
