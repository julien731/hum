# Steps for writing a spec

One way from an idea to a spec, for a session that works better with a path laid out.

1. Read the project's README, the titles and keys of the specs under `hum/specs/`, and the code the idea touches.
2. Tell the user in two or three sentences what you understood: the problem, who has it, what changes for them. Let them correct it.
3. Look up the facts from outside that limit the feature, such as a regulation or what a service allows, and keep the link for each.
4. Ask about the scope: what a reader might expect that this feature won't do.
5. Ask about the rules: what must hold in every case, who may do what, what happens at the limits (nothing there, too much, twice, too late).
6. Write down every answer that was "I don't know" as an open question, with what depends on it.
7. Choose the feature's folder name and a key no other spec uses, and write the file as a draft.
8. Turn each rule and each thing in scope into at least one acceptance criterion someone could watch.
9. Run `hum validate hum/specs/<feature>`, fix each problem it prints, and run it again until it prints none.
10. Show the user the rules, the criteria and the open questions. Change what they correct, and repeat step 9.
11. When they say it is right, set `status: approved` and tell them that merging it is what approves it.

To change an existing spec, read the whole file and its plan first, make the change under the IDs already there, then go on from step 9.
