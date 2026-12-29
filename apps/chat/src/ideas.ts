// What a new conversation offers a few of: things to ask a general assistant, and among them one app to make, as it
// can make those too. `label` is the pill; `ask` is what it puts in the box, to read and change before it is sent. An
// app is small enough to write in one answer, with no server, and useful once it runs, with enough said that the first
// version is the app and not a sketch of it.

export interface Idea {
  label: string;
  ask: string;
}

/** Things to ask, write and think through: nothing is made for these. */
const ASK: Idea[] = [
  { label: "Plan a weekend away", ask: "Help me plan a weekend away. Ask me where I start from, what I like and what I want to spend, then suggest two places." },
  { label: "Explain something simply", ask: "Explain how a heat pump works, as you would to a curious twelve-year-old." },
  { label: "Write a hard email", ask: "Help me write an email that says no to a request without spoiling things between us. Ask me what it is about first." },
  { label: "Decide between two things", ask: "Help me decide between two options. Ask me what they are and what matters to me, then lay out what I give up with each." },
  { label: "Sum up what I paste", ask: "I'll paste a text. Give me its main points in five lines, then say what is missing from it." },
  { label: "Get ready for an interview", ask: "Help me get ready for a job interview. Ask me which job, then ask me its five likeliest questions, one at a time." },
  { label: "Cook with what I have", ask: "Suggest three dinners from what I have at home. Ask me what is in the fridge first." },
  { label: "Learn something in a week", ask: "Make me a one-week plan to learn the basics of something. Ask me what, and how much time I have a day." },
  { label: "Name something", ask: "Help me find a name. Ask me what it is for and what it should feel like, then give me ten, the best three first." },
  { label: "Check my reasoning", ask: "I'll describe a decision I'm about to make. Tell me what I may be missing, and what would change your mind." },
  { label: "What can you do here?", ask: "What can you do for me here in Alto, and what can't you?" },
  { label: "Which app would save me time?", ask: "Ask me a few questions about my days, then tell me which small app would save me the most time." },
];

/** Apps to make. */
const APPS: Idea[] = [
  { label: "Habit tracker with streaks", ask: "Make a habit tracker: a list of habits I can add, a row of the last 14 days to tick for each, and the current and longest streak beside it." },
  { label: "Split a bill with friends", ask: "Make a bill splitter: I add people and the items each one had, with tax and tip, and it shows what each person owes and who pays whom." },
  { label: "Weekly meal planner", ask: "Make a weekly meal planner: a grid of seven days by breakfast, lunch and dinner that I fill in, and a shopping list built from the ingredients I note under each meal." },
  { label: "Flashcards that repeat what I miss", ask: "Make a flashcard app with decks I can write: it shows a card, I flip it and say whether I knew it, and cards I miss come back sooner than ones I know." },
  { label: "Subscription tracker", ask: "Make a subscription tracker: I add each subscription with its price and renewal date, and it shows what I spend a month and a year and what renews next." },
  { label: "Kanban board", ask: "Make a kanban board with To do, Doing and Done columns: I add cards, drag them between columns and reorder them, and can rename or add columns." },
  { label: "Workout log", ask: "Make a workout log: I pick an exercise, log sets with weight and reps, and see my last session and my best for that exercise while I log." },
  { label: "Time zone meeting planner", ask: "Make a meeting planner across time zones: I add cities, drag a time slider, and see the hour in each city with working hours marked so I can find a slot that suits everyone." },
  { label: "Reading list with notes", ask: "Make a reading list: books I want to read, am reading and have finished, with a rating and notes for each, and a count of books finished this year." },
  { label: "Expense tracker with a chart", ask: "Make an expense tracker: I add expenses with an amount, category and date, and see this month's total, a chart by category and the list below it." },
  { label: "Markdown notes", ask: "Make a notes app: a list of notes on the left and an editor on the right that shows Markdown as formatted text, with search across all notes." },
  { label: "Focus timer with a day's log", ask: "Make a focus timer: 25 minutes of work then a 5 minute break, with a label for what I'm working on and a log of today's finished sessions by label." },
  { label: "Packing list by trip", ask: "Make a packing list app: I say how many days and what kind of trip, it suggests a list by category that I can edit, and I tick things off as I pack." },
  { label: "Colour palette maker", ask: "Make a colour palette maker: I pick a base colour and it gives matching palettes, shows each colour's hex and contrast against black and white, and copies a hex on click." },
  { label: "Mood journal", ask: "Make a mood journal: once a day I pick a mood and write a line, and a calendar of the month shows each day in its mood's colour with the line on hover." },
  { label: "Unit and currency converter", ask: "Make a converter for length, weight, temperature and volume: I type in either field and the other updates, with a swap button and my recent conversions listed." },
  { label: "Typing speed test", ask: "Make a typing speed test: a passage to type for 60 seconds with mistakes marked as I go, then words a minute, accuracy and my best score so far." },
  { label: "Recipe scaler", ask: "Make a recipe scaler: I paste a recipe's ingredients, pick how many servings I want, and it rescales every amount, in sensible fractions, with a checkbox for each as I cook." },
  { label: "Countdown to my events", ask: "Make a countdown app: I add events with a date, and each shows as a card counting down in days, hours and minutes, the nearest first, the past ones faded." },
  { label: "Plant watering schedule", ask: "Make a plant care app: I add each plant with how often it needs water, mark when I watered it, and see which plants are due today and which are overdue." },
  { label: "Savings goal tracker", ask: "Make a savings tracker: goals with a target and a date, deposits I log toward each, a progress bar, and how much a week I need to save to get there in time." },
  { label: "Invoice maker", ask: "Make an invoice maker: my details, the client's, line items with quantity and rate, tax, and a total, laid out as a clean invoice I can print or save as a PDF." },
  { label: "Memory card game", ask: "Make a memory game: a grid of face-down cards to match in pairs, with a move count, a timer, three sizes of grid and my best result for each." },
  { label: "Decision wheel", ask: "Make a decision wheel: I type the options, spin, and it lands on one with a little flourish; it keeps my lists so I can spin the same one again." },
];


/** Whether `text` is an idea as it came, with nothing of the person's own in it. */
export const isIdea = (text: string) => [...ASK, ...APPS].some((idea) => idea.ask === text);

const some = (from: Idea[], count: number) => {
  const pool = [...from];
  return Array.from({ length: Math.min(count, pool.length) }, () => pool.splice(Math.floor(Math.random() * pool.length), 1)[0]!);
};
/** `count` ideas, a different few each time: one of them an app from four on, two from six on, and the rest things to ask. */
export function someIdeas(count: number): Idea[] {
  const apps = count >= 6 ? 2 : count >= 4 ? 1 : 0;
  return [...some(ASK, count - apps), ...some(APPS, apps)];
}
