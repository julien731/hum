# Working a problem through

For the moments when the answer isn't obvious: a test that fails for a reason you can't see, two ways to meet a criterion, a plan that doesn't fit the code. Write the answers down before you act on them.

**What is asked.** Restate the criterion in your own words. What would a person see that tells them it is met? What would they see if it were met badly?

**What is known.** List what you have read in the code and seen a command print. Keep it apart from what you assume. An assumption that the whole approach rests on is worth one command to confirm.

**The options.** Name at least two ways forward, with what each one costs: files touched, behaviour changed for others, risk of breaking what works. The smallest change that meets the criterion as written usually wins. If none meets it, the item needs a person.

**The failure, when there is one.** Quote the exact message. Say what it means before saying what to change. Reproduce it with the narrowest command you can. Change one thing, run that command again, and compare.

**The decision.** One sentence: what you will do, and what result would prove it wrong. If that result comes, return to the options instead of patching around it.
