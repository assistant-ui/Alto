// The shell can hear and refuse these questions before it loads the code that asks them.
import type { StartSheet } from "../../agents/assistant/host-calls";
import type { FileQuestion } from "../../agents/assistant/file-access";
import type { KeyQuestion } from "../../agents/assistant/ai-key";
import type { ConnectionPrompt } from "../../account/connections/connections-account";
import { promptQueue } from "./prompt-queue";

export const startSheets = promptQueue<StartSheet>();
export const fileQuestions = promptQueue<FileQuestion>();
export const keyQuestions = promptQueue<KeyQuestion>();
export const connections = promptQueue<ConnectionPrompt>();
