// The design system registers on the browser window. Keep its exports local during prerendering.
import * as React from "react";
import * as ReactDOM from "react-dom";

export const host = Object.assign(typeof window === "undefined" ? {} : window, { React, ReactDOM });
