# 1.12.0: Cly's identity, symbols in written maths

## Who Cly is

Asked which model it is ("are you GPT or Claude?"), Cly used to call itself an assistant
developed by Google/Gemini. It now introduces itself the way the original Clymber Cly did,
"Cly, the study companion inside Clymber, a CAT preparation platform", and says it cannot share
details about the technology behind it. It neither names nor denies any model or company.

- `IDENTITY_RULES` in [server/conduct.mjs](../server/conduct.mjs) is the first part of
  `CONDUCT_RULES`, so it is in every text, voice and homepage instruction.
- In text chat, a plain question about Cly itself ("which model are you", "kya tum Gemini ho",
  "who made you", "tum kaun ho") is answered by the server without a Gemini call
  (`isIdentityQuestion` and `identityReply`, used at the top of `generateText` in
  [server/provider.mjs](../server/provider.mjs)), in English or Hinglish. Maths questions that
  mention a model, such as "which model should I use, mixture or alligation?", are not caught.
- Voice cannot be intercepted this way; there the instruction alone applies.

## Symbols in written maths

Written replies put every expression in LaTeX, also inside a sentence: "\\(y - x = 4\\)", not
"y minus x is 4". Operators are never spelled in words in text. Ordinary numbers, percentages and
money stay plain text. Voice still speaks maths in words; the equations it shows are LaTeX as
before. See `DISPLAY_MATH_RULES` in [server/policy.mjs](../server/policy.mjs).

## Short answers

Asked for just the answer, Cly writes one or two short lines ("So \\(x = 5\\).") and never splits
one expression across lines or puts one symbol on each line.
