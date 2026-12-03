# GPS Plan: {{MONTH}}

The source of truth for the Today widget. Edit this file and the widget
updates within a second — there is nothing else to press.

Task line format: a markdown checkbox, then
`ID | task | due: YYYY-MM-DD | P1-P5 | track | link: https://...` — see T-001
below for a real one. (This paragraph is prose on purpose: a sample task line
here would be read as a task and counted as a line that did not parse.)

Priority, track and link are each optional. Only `https://` links are
accepted; anything else on the line is ignored. Tick a box here or in the
widget — the two stay in step.

## GOALS

- G1. Replace this with the outcome you want by the end of the quarter.
- G2. Two or three is plenty. The widget never shows this section; it is here
  so the plan has a reason.

## PRIORITIES (in order)

1. P1 The thing that matters most
2. P2 The next thing
3. P3 Everything else

## STEPS

- [ ] T-001 | Replace this with your first real task | due: {{TODAY}} | P1 | setup
- [ ] T-002 | Add a link to one and it gets a ↗ you can click | due: {{TODAY}} | P2 | setup | link: https://example.com

## INTERVIEW PREP ROTATION

Optional. The recurring "Daily prep" block shows the line for today, with the
TYPE as a small grey label. A day with no line of its own falls back to the
weekday type below. Delete this whole section if you do not want it.

Weekday types: mon=behavioural, tue=system design, wed=coding, thu=project, fri=mock, sat=weak spot, sun=review

- {{TODAY}} | behavioural | Replace with the question you want to practise
