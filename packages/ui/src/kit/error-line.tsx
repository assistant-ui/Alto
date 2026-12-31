import type { ComponentProps } from "react";
import { cx } from "./cx";
import "./error-line.css";

/** One line that says something a person did failed, beside what they did, read out as it appears. Its size and place are the page's (`className`). With a title or a way on, use `Notice`; for a field, `Field`'s `error`. */
export const ErrorLine = ({ className, ...props }: ComponentProps<"p">) => <p role="alert" {...props} className={cx("error-line", className)} />;
