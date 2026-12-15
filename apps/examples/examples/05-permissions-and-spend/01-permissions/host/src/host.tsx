import { useState } from "react";
import { type PermissionRequest } from "@assistant-ui/appos-host";
import { AppOSApp } from "@assistant-ui/appos-host/react";
import { echoModel } from "./echo-model";

// "prompt" asks the visitor the first time the app uses AI. onPermissionRequest asks in your own UI; without it,
// <AppOSApp> shows a small built-in dialog over the frame. The answer holds until the page reloads.
export default function Host() {
  const [asking, setAsking] = useState<{ request: PermissionRequest; answer: (allow: boolean) => void }>();

  const onPermissionRequest = (request: PermissionRequest) =>
    new Promise<boolean>((resolve) =>
      setAsking({
        request,
        answer: (allow) => {
          setAsking(undefined);
          resolve(allow);
        },
      }),
    );

  return (
    <>
      {asking && (
        <div className="toolbar" role="alertdialog" aria-label="Permission">
          <span>
            <strong>{asking.request.app.name}</strong> wants to use {asking.request.capability}.
          </span>
          <button onClick={() => asking.answer(false)}>Don't allow</button>
          <button className="primary" onClick={() => asking.answer(true)}>
            Allow
          </button>
        </div>
      )}
      <AppOSApp
        src="/apps/permissions.wbn"
        services={{ ai: echoModel }}
        permissions={{ ai: "prompt" }}
        onPermissionRequest={onPermissionRequest}
        style={{ flex: 1 }}
      />
    </>
  );
}
