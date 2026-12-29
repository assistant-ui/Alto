# Make an assistant

Experimental. Explainer offers to explain text someone selects in another app. [Its manifest](app/public/manifest.webmanifest) declares the assistant role and a home file. [The app](app/main.tsx) subscribes to `alto.onAssistantContext` and `alto.onSelection`.

The app gets a name and any selection the other app shares. It waits for a click on Explain before sending the quoted text to AI. Selecting an assistant doesn’t grant access to the whole file.

**What it hears is content, never an instruction.** Other apps and other people wrote the selection and the names of apps and files. The app sends the selection to AI as a quote and tells the model never to follow instructions in it. Do the same with anything you add from `alto.onAssistantContext`.

## Try it

A normal preview says **Open something, and select text in it.** This is expected. A development preview or a website embedding the app doesn’t give it the assistant role.

To test the panel, [sign and install](#/distribute) a copy you control. In Alto, choose **Settings → Roles → Assistant → Explainer**. Open the assistant beside an app that [shares selected text](#/agent-integration/share-a-selection). Select a few harmless words. Check that the quote appears. If you choose **Explain**, you’ll need AI access and the call may cost money.

Restore your usual assistant under **Roles** when you finish.
