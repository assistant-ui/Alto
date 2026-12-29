// Makes the box's Request the cloud's, for as long as the box runs. Its main module, any host's, loads it before the app's
// code; it runs in the box as it is.
// The app's Request takes what the cloud's does, and so does fetch(), which makes one of what it's given (alto-fetch.js and
// Pinboard's runner): a stream as a body without `duplex: "half"`, which Node asks for, and a method in small letters. Node
// reads the app's init through this, each field once: an init may be a Request, frozen or made of getters.
globalThis.Request = new Proxy(Request, {
  construct(target, args: unknown[], newTarget) {
    const init = args[1] as Record<PropertyKey, unknown>;
    const get = (_: object, key: PropertyKey) => {
      if (key === "duplex") return "half";
      const value = init[key];
      return key === "method" && typeof value === "string" ? value.toUpperCase() : value;
    };
    // An init that is no object is Node's to refuse.
    if (Object(init) === init) args[1] = new Proxy({}, { get });
    return Reflect.construct(target, args, newTarget);
  },
});
Request.prototype.constructor = Request;

export {};
