# Steps for building an item

One way through an item, for a session that works better with a path laid out. Each step ends with something you can point at.

1. Run `hum item start <ID>` and read the brief to the end. For an item under way, read where it stands too: the evidence so far, the last result of the checks and CI, the answers to its questions.
2. Read the code the footprint names, and the tests next to it. Note how the project names things, lays out its tests and writes its comments.
3. Write down, for each acceptance criterion, the change that meets it and what will show it.
4. Take the criteria one at a time. For each: write the test, see it fail for the right reason, make it pass, and commit.
5. Run the project's checks yourself as you go, with the commands `hum/config.yaml` lists under `checks`.
6. Write the evidence file: intent, proof for each criterion by its ID, deviations, risk, where to look.
7. Commit everything, then run `hum item check <ID> --evidence <file>`. Fix what it reports in a new commit and run it again.
8. Run `hum item push <ID> --evidence <file>`. When CI fails, read each failure it prints, fix it in a new commit, and go back to step 7.
9. When the push reports that CI passed, tell the user where the draft pull request is and stop.

At any step, when the plan can't be followed or the same failure returns after two different fixes, stop with `hum item block` and ask.
