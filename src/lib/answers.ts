/**
 * A puzzle's answers, stored in its one `answer` column, one per line: most puzzles have a single
 * answer, some several (see `answerCount`).
 */

/** Its answers, in order (none when unsolved). */
export const splitAnswers = (answer: string | null | undefined) =>
  (answer ?? "")
    .split("\n")
    .map(a => a.trim())
    .filter(Boolean);

/** Answers back into the column (null for none), uppercased as answers are. */
export function joinAnswers(answers: string[]) {
  const kept = answers.map(a => a.trim().toUpperCase()).filter(Boolean);
  return kept.length > 0 ? kept.join("\n") : null;
}

/** For reading: "FOO · BAR". */
export const formatAnswers = (answer: string | null | undefined) =>
  splitAnswers(answer).join(" · ");

/**
 * What someone typed into one box for several answers ("FOO; BAR", or "FOO · BAR" as it's shown),
 * as the column holds them.
 */
export const parseTypedAnswers = (typed: string) => joinAnswers(typed.split(/[;\n·]/));

/** For comparing guesses: case, spaces and punctuation don't matter ("Ice-cream" = "ICECREAM"). */
export const normalizeAnswer = (answer: string) =>
  answer.toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");

/**
 * Entering a puzzle's answer marks it solved (on the board and the puzzle page alike), once all of
 * its answers are in. Returns the status change to send along with the answer, if any.
 */
export function solvedByAnswer(
  answer: string | null,
  puzzle: {answerCount: number; status: string | null}
): {status: "solved"} | Record<string, never> {
  const isSolved = puzzle.status === "solved" || puzzle.status === "backsolved";
  return !isSolved && splitAnswers(answer).length >= Math.max(1, puzzle.answerCount)
    ? {status: "solved"}
    : {};
}

/**
 * A puzzle's answers once `added` (a guess the hunt said is correct) is in: with one answer, it
 * replaces it; with several, it joins those found so far, unless it's already among them.
 */
export function withAddedAnswer(current: string | null, added: string, answerCount: number) {
  if (answerCount <= 1) return joinAnswers([added]);
  const found = splitAnswers(current);
  const isFound = found.some(a => normalizeAnswer(a) === normalizeAnswer(added));
  return joinAnswers(isFound ? found : [...found, added]);
}

/**
 * A puzzle's answers after someone edited some of its answer boxes, from `before` (what the boxes
 * showed, by box) to `edits` (what they typed, by box), applied to its `latest` answers: only the
 * answers they changed or cleared change, and what they typed is added, so an answer a teammate
 * entered meanwhile isn't wiped out (answers are stored in order, not by box, so a teammate's
 * answer may well sit where your box was).
 */
export function withAnswerEdits(
  latest: string | null,
  before: readonly string[],
  edits: Readonly<Record<number, string>>
) {
  const answers = splitAnswers(latest);
  const indexOf = (answer: string) =>
    answers.findIndex(a => normalizeAnswer(a) === normalizeAnswer(answer));
  for (const [box, typed] of Object.entries(edits)) {
    const was = (before[Number(box)] ?? "").trim();
    const now = typed.trim();
    if (was.toUpperCase() === now.toUpperCase()) continue;
    const at = was ? indexOf(was) : -1;
    if (now && indexOf(now) !== -1 && indexOf(now) !== at) {
      // Already there (a teammate typed it too): just drop what this box replaced.
      if (at !== -1) answers.splice(at, 1);
    } else if (now) {
      if (at !== -1) answers[at] = now;
      else answers.push(now);
    } else if (at !== -1) {
      answers.splice(at, 1);
    }
  }
  return joinAnswers(answers);
}

/**
 * The same, for answers typed into one box ("FOO; BAR", as the board edits them): from `before`
 * (the answers when they started typing) to `typed`, applied to the `latest` answers. Only the
 * answers they added or took out change (one they changed is changed where it is), so an answer a
 * teammate entered meanwhile isn't wiped out. `latest` itself when they changed nothing.
 */
export function withTypedAnswers(latest: string | null, before: string | null, typed: string) {
  const was = splitAnswers(before).map(a => a.toUpperCase());
  const now = splitAnswers(parseTypedAnswers(typed));
  const removed = was.flatMap((answer, box) => (now.includes(answer) ? [] : [box]));
  const added = now.filter((answer, i) => !was.includes(answer) && now.indexOf(answer) === i);
  if (removed.length === 0 && added.length === 0) return latest;
  // As boxes: each answer taken out is a box changed to one added (or cleared), and the rest of
  // those added are new boxes.
  const edits: Record<number, string> = {};
  for (const [i, box] of removed.entries()) edits[box] = added[i] ?? "";
  for (const [i, answer] of added.slice(removed.length).entries()) edits[was.length + i] = answer;
  return withAnswerEdits(latest, was, edits);
}

/**
 * What saving an answer box (the board's) changes: from `before` (its answer when they started
 * typing) to `typed`, applied to its `latest` answer. Undefined when that changes nothing; empty
 * clears it. With several answers, one a teammate entered meanwhile stays (`withTypedAnswers`);
 * a single answer is replaced, unless they typed back what was there.
 */
export function typedAnswerChange(
  latest: string | null,
  before: string | null,
  typed: string,
  answerCount: number
) {
  if (answerCount > 1) {
    const answer = withTypedAnswers(latest, before, typed);
    return answer === latest ? undefined : (answer ?? "");
  }
  const answer = joinAnswers([typed]) ?? "";
  return answer === (before ?? "") || answer === (latest ?? "") ? undefined : answer;
}
