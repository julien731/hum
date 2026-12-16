// A skill's main text gives the goal, the reasons and what "done" means (M2/TD-14). Strong models
// follow shouted instructions too literally, and a model asked to check its own work mostly agrees
// with itself: checks belong to tools.

const CAPITALS = /\b(?:MUST|NEVER|ALWAYS|IMPORTANT|CRITICAL|REQUIRED|MANDATORY|WARNING|DO NOT|DON'T|NOT|ONLY|STOP)\b/;
/** Two words in capitals in a row: no acronym reads like that. */
const CAPITAL_RUN = /\b[A-Z]{3,}(?:\s+[A-Z]{2,})+\b/;
const SELF_CHECK =
  /\b(?:double[- ]check|(?:check|review|verify|re-?read|reflect on) your (?:own )?(?:work|answer|output|changes|code)|ask yourself|are you sure)\b/i;

/** The text a model reads as prose: no frontmatter, and no code, where capitals are names. */
function prose(skill: string): string {
  return skill
    .replace(/^---\n[\s\S]*?\n---\n/, "")
    .replace(/^(`{3,}|~{3,})[\s\S]*?^\1.*$/gm, "")
    .replace(/`[^`\n]*`/g, "");
}

export function leanProblems(skill: string): string[] {
  const text = prose(skill);
  const problems: string[] = [];
  const shouted = CAPITALS.exec(text) ?? CAPITAL_RUN.exec(text);
  if (shouted) problems.push(`an instruction in capitals: "${shouted[0]}"`);
  const selfCheck = SELF_CHECK.exec(text);
  if (selfCheck) problems.push(`a prompted self-check: "${selfCheck[0]}"`);
  return problems;
}
