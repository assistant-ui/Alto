# Set up AI and voice

You can use Alto without AI. To ask [Chat](01-ask-alto.md) a question or have it make an app, you need a key from an AI provider. **Your provider bills you for API calls.**

- **Anthropic** works with the service built into Alto. Start below.
- For **OpenAI, Google** or several keys, check [where requests go](#use-another-provider), then [switch to AI Gateway](#switch-to-ai-gateway).
- To [dictate a message](#dictate-a-message), you can try your browser’s speech service without adding a key.

## Add your first key

If you use Claude, [API billing is separate from your subscription](https://support.claude.com/en/articles/9876003-why-is-claude-api-usage-billed-separately-from-my-paid-claude-plan). [Create a Developer API key](https://platform.claude.com/docs/en/get-api-key) for one workspace. Paste it in Settings, never in a message.

1. Sign in to Alto. Open the account menu and choose **Settings → AI & voice**.
2. Under **Anthropic API key**, enter your key and choose **Save**. If **Key on this device** shows your key, check the last characters and account email. **Save to account** moves that key into your account. If it belongs to someone else, leave it alone and enter yours in the field above.
3. Open [Ask Alto](01-ask-alto.md#start-a-conversation) and send a short question. When Chat asks to use AI, check any daily limit before you choose **Allow**.

## Remove a key

In **Settings → AI & voice**, check where the key is saved.

- **Encrypted in your Alto account** means the key works wherever you sign in. Sign out to stop using it on this computer. **Remove** affects all your devices.
- **Key on this device** works while you’re signed out. On a borrowed computer, use **Remove from this device** only for a key you added. Then [sign out](../04-help/02-your-data.md#leave-a-shared-computer).

If someone else could have seen your key, revoke it with the provider too.

## Control spending

**Will I be charged for a friend’s AI messages?** When a friend uses Alto’s AI from their own account, the provider bills their key. Sharing a file doesn’t pass along yours. On a shared computer, someone could still use a [key saved on the device](#remove-a-key).

**A server connection added for a file is different.** The file’s owner and editors use it through the app with the key or sign-in of whoever added it, so any cost goes to that account. People who can only view the file can’t use it. [Check what you connect](02-app-permissions.md#connect-an-outside-service).

**A $1 limit in Alto can’t guarantee a $1 daily bill.** With **Alto (built in)**, the amount is an [estimate](https://alto-os.com/terms) **per app, per UTC day**. Chat and a second app with a $1 limit each can use $2 between them. A request can reserve some of the remaining amount before it starts.

Open **Settings → App permissions** and find the app.

- Check **Today** and use **Change limit** to edit the amount. The day starts at midnight UTC.
- To block future calls from this app, choose **Turn off** beside AI. Use **Ask again** if you want to review the next request.

Check your provider’s usage page and the limits it offers. AI Gateway, an [external assistant](06-connect-an-agent.md) and a [coding agent](05-agents.md) can all incur costs outside Alto’s built-in limit.

## See which model answers

**Alto (built in)** only has Claude.

| The app asks for | What happens |
| --- | --- |
| A Claude model | That model answers. |
| No model | Claude Haiku 5.5 answers. |
| Another provider’s model, or one Alto doesn’t recognize | Alto asks whether Claude Haiku 5.5 may answer instead. If you’re signed out, the app gets an error. |

If you choose **Use Claude**, Anthropic gets what the app sends and bills you. The app’s daily limit still applies. Alto remembers your answer for that app, **Not now** too. To change it, open **Settings → App permissions** and find **Claude Haiku 5.5 for other models**. It doesn’t carry over to AI Gateway.

## Use another provider

AI Gateway handles AI calls from every app you’ve allowed on your account. Sharing a file doesn’t give someone else your keys or permissions.

The provider that answers gets what the app sends, including any attachments, and bills you. **Alto’s daily limits don’t apply.** Gateway keys don’t yet have the [extra encryption used for the key in Settings](https://alto-os.com/privacy).

The gateway checks Anthropic first, then OpenAI, then Google. The first one with a key is the **default**. Without any keys, calls stop.

| The app asks for | Who gets the request |
| --- | --- |
| A provider with a key | That provider. |
| A provider without a key, or a model the gateway can’t match to a provider | The default provider, only if you’ve allowed it to answer instead for this app. |
| No provider or model | The default provider, without another question. Adding or removing a key can change this immediately. |

### Can Google answer instead?

If Alto asks **Use Google for Canvas?**, your choice covers **every provider without a key** for Canvas. Say you have only a Google key. If you choose **Use Google** when Canvas asks for Anthropic, Google can answer for OpenAI too, without asking again. **Not now** blocks both substitutions until you change it. If the default changes to a provider you haven’t approved or declined, Alto asks about that provider before it can fill in.

Open **Settings → App permissions** and find Canvas.

- Beside **Google for providers without a key**, choose **Turn off** or **Allow**. The row names the provider Alto asked about. Even with this off, Google can answer requests for Google and, as the default, ones that name no provider or model.
- To stop all AI calls from Canvas, choose **Turn off** beside **AI**.

### Switch to AI Gateway

1. Open **Settings → Roles → AI gateway**. Choose **Get AI Gateway** if offered, or add **AI Gateway** from [Explore](https://alto-os.com/explore).
2. Open the app. Save a key under the provider’s name.
3. Return to **Settings → Roles → AI gateway** and select **AI Gateway**.
4. In Chat, choose the model name under the message box. GPT choices need a gateway and an OpenAI key to reach OpenAI. Try a short request with sample text. In AI Gateway check **Calls, last 30 days**. Check the provider’s own usage page for charges.

To switch back, select **Alto (built in)** under **AI gateway**. That changes the service. To remove a saved gateway key, open AI Gateway and choose **Remove** beside it.

## Dictate a message

In **Settings → AI & voice → Transcription**, start with **This browser**. Availability depends on your browser and language. In Chat, choose **Dictate** beside the message box. Allow the microphone when asked, choose **Stop dictating** when done and check the words before sending.

With **ElevenLabs**, audio goes to ElevenLabs using the separate key you enter here. Anyone using Alto on that device can keep using the key after you sign out. On a shared device, choose **Remove from this device** beside your key before leaving.

If dictation won’t start, check [the app’s microphone permission](02-app-permissions.md#change-your-answer), the browser’s site permissions and the device’s microphone settings.
