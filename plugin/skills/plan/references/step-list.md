# Steps for writing a plan

One way from a spec to a plan, for a session that works better with a path laid out.

1. Read the spec to the end. Note its key, its status, each acceptance criterion and each question that isn't answered.
2. Read the code the feature meets. Note the folders, the interfaces and the tests it would change.
3. Go through the open questions. Ask the user the ones they can decide, look up the ones that documentation answers, and note which of the others block work.
4. List the choices that rest on something outside the project, such as a library or a service. Look up the ones that would be costly to undo, and keep the link for the decision.
5. List the capabilities a user would recognise once the feature is there. Each is an item, until there is a real reason to split it.
6. For each pair of items, ask what the second needs from the first. If it is an interface, write the interface down as a technical decision and drop the dependency.
7. Add a spike for each question that blocks an item, and make that item depend on it.
8. Write each item: what it depends on and why, its footprint, its criteria, its tests.
9. Put each acceptance criterion of the spec next to the items that meet it. One with no item is missing work.
10. Run `hum shared-files`. For each file it lists that two or more items have in their footprint, propose a rule to the user.
11. Run `hum validate hum/specs/<feature>`, fix each problem it prints, and run it again until it prints none.
12. Show the user the decisions, the items and what can run together. Change what they correct, and repeat step 11.
13. When they say it is right and the spec is approved, set `status: approved` and tell them that merging it is what approves it.
