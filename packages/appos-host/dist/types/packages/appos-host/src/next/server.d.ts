export declare class NextRequest extends Request {
    get nextUrl(): URL;
    get cookies(): {
        get: (name: string) => {
            name: string;
            value: string;
        } | undefined;
        getAll: () => {
            name: string;
            value: string;
        }[];
        has: (name: string) => boolean;
    };
}
export declare class NextResponse extends Response {
    static json(body: unknown, init?: ResponseInit): NextResponse;
    static redirect(url: string | URL, init?: number | ResponseInit): NextResponse;
    static next(): never;
    static rewrite(): never;
}
/** Runs `task` after the response, as Next's `after()` does. */
export declare function after(task: Promise<unknown> | (() => unknown)): void;
