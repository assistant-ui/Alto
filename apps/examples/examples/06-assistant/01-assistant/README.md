# Your own assistant

Any app can be a person's assistant. It says so in [its manifest](app/public/manifest.webmanifest) with `"roles": ["assistant"]`, and has a home file (`"home": true`), which Alto opens in the panel beside whatever the person has open. The person picks it in Alto's Settings, under Roles; no app can ask to be picked.

While the panel is open, `alto.onAssistantContext` says what is in front, the app and its file's name, and `alto.onSelection` what is selected there, where that app shares it. Alto says the same in a line above the page. This one quotes the selected text and explains it with the AI every app has.

The role also lets an app make apps for the person (`alto.drafts`), which this one doesn't. It gives nothing else: no file's content, and AI is asked for like any app's. Here in the gallery it hears nothing: only Alto has the role.
