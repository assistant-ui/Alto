"use generative";

import { defineToolkit, humanTool } from "../lib/assistant-ui-react";

export default defineToolkit({
  select_date: {
    description: "Ask the user to pick a date.",
    parameters: { type: "object", properties: {} },
    execute: humanTool(),
    render: () => <p>Pick a date</p>,
  },
});
