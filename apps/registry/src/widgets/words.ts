export type Word = { word: string; /** How it is said. */ said: string; means: string; /** It in a sentence. */ used: string };

export const WORDS: Word[] = [
  { word: "Token", said: "toh·kuhn", means: "A piece of a word. Models read and write in these.", used: "That whole book is about 90,000 tokens." },
  { word: "Grounding", said: "grown·ding", means: "Tying an answer to real sources, not memory.", used: "Grounding it in our docs stopped the guessing." },
  { word: "Context", said: "kon·tekst", means: "All a model can see at once while it answers.", used: "Paste the email in, so it has the context." },
  { word: "Agent", said: "ay·juhnt", means: "A model that takes steps and uses tools to get a job done.", used: "My agent booked the train while I slept." },
  { word: "Eval", said: "ee·val", means: "A test of how well a model does at one thing.", used: "Write the eval first, then change the prompt." },
  { word: "Hallucinate", said: "huh·loo·suh·nayt", means: "To say something untrue as if it were a fact.", used: "It hallucinated a café that never existed." },
  { word: "Embedding", said: "em·bed·ing", means: "Meaning turned into numbers, so like sits near like.", used: "Embeddings put “sofa” right beside “couch”." },
  { word: "Inference", said: "in·fer·uhns", means: "A trained model at work, giving an answer.", used: "Training took weeks. Inference takes a second." },
  { word: "Distill", said: "dih·stil", means: "To teach a small model with a big one's answers.", used: "They distilled it until it fit on a phone." },
  { word: "Multimodal", said: "mul·tee·moh·dl", means: "At home with pictures and sound, not only words.", used: "It's multimodal, so just show it the photo." },
];
