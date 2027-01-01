# Privacy policy

Last updated January 1, 2027

Alto is made by AgentbaseAI Inc., a Delaware company in San Francisco. This page says what Alto keeps about you, who else gets it, and what you can do about it. It covers alto-os.com, Alto for Mac, the Alto cloud and Alto's command line tools. Questions: [privacy@assistant-ui.com](mailto:privacy@assistant-ui.com).

## In short

- Your files are yours. We store them so that Alto works.
- We don't sell your personal information, show ads, or use your files to train AI models.
- Other people's apps run in Alto. An app can read the files you use with it.
- Our servers can read what they store. Alto is not end-to-end encrypted.
- There is no button to delete your account yet. Email us and we do it by hand.

## What we keep

**Your account.** You sign in with an assistant-ui account. It holds your name, email address, picture, and how you sign in (password as a hash, passkey, Google or Apple). It also records each sign-in and security change: time, IP address, browser, city and country. Alto keeps your email, name, picture, handle and the organizations you belong to. Your handle starts as the part of your email before the @, and you can change it.

**Your files.** What you and your apps put in files, their names and folders, attachments, and who you share them with. Also who was on a file before, when it was made and last changed, and who last had it open and when. We also keep count of how much you store. If someone who runs Alto changes, or prepares to change, who a file or an app's key is shared with, we keep who did it, when, for whom and why, and tell the owner if it changed.

**Drafts without an account.** A draft you make without an account is on our servers. It's deleted 24 hours after it was last open, unless you sign in and keep it. If its page stays open, it can stay up to 7 days longer. This is for Canvas and Stickies. We don't know whose a draft is, only which browser made it. Anyone using that browser can open it, delete it, or add it to their account.

**Your conversations with Chat.** Chat is Alto's assistant. In your account we keep what you write to it and what it answers, the pictures and text files you attach, and the steps it took to make an app, with parts of that app's code. You can delete a conversation in Chat. With your yes, Chat can read and change the file you have open, through that file's app. What it reads there goes to the AI provider whose key you added, as part of your request, and stays in the conversation in your account until you delete it. What it writes goes to the file's app, and to everybody the file is shared with.

**Your Home.** Which apps, and which files and folders in Alto's cloud, are on it, with their names and where they stand, and how Home is shown, and when and in which of your browsers each was last changed. Files and folders on a host you run yourself are left out. When you remove something, we keep only a code that tells your other devices it is gone.

**Connections and keys.** The credentials for what you connect: GitHub, an Atmosphere account, other servers, AI keys. For a server you add to a shared file, also how often each person on it used it, and when last.

**Apps you publish.** Their name, description and builds, your notes on them, and when each was published and by whom. Published apps are public, under your handle.

**Agents.** Which files your agents may open, when you let each in and when it was last active, a log of what they do there and of what happens in those files, and your messages to them. If you run agents on your own computer through Alto, also that computer's name and folders, which agents are on it, when it was last online, the public keys of the browsers you start agents from, and the agent's full log, with your prompts and what its tools printed.

**Settings and notices.** What you allowed each app, and when and in which of your browsers you last decided it, what each app spent of your AI key today, other sites you let open your apps, your invites, recent notices from apps, and the devices you turned notifications on for.

**Logs and error reports.** Our servers log requests, with your IP address, browser, and the page asked for. We also count some requests by IP address to stop abuse. We also count drafts made without an account by network, so that nobody uses up the day's limit for everyone. When something breaks or is slow, Alto sends us the error message, the app, the page's path and what kind of device it is. We don't add your name, but these can contain your Alto ID, a handle, a file name, or words an app put there. Alto also counts how long it takes to load, to open things and to answer presses, keys and scrolling, also when you're signed out: how long, on which kind of page or in which of our apps, with Alto's version, the kind of device and browser, and how fast your connection answers. We don't add your name, your account, what you typed or the names of your files.

**Discord.** During the developer preview, using Alto signed in takes joining our Discord. We keep your Discord ID, whether you are in our server, and which Alto accounts your Discord account was used for. Joining adds you to our Discord server, where other members can see you.

**Emails you send us.** Your address, what you write and attach, and our answers.

## What stays with you

- Drafts of apps you build, some settings, and an ElevenLabs key are stored in your browser. A copy of changes you haven't committed in Forge is, too. It stays there after you sign out, and Forge shows it to nobody else. An Anthropic key you save while signed out is stored in your browser as well. So are your conversations in Alto's earlier chat: they go to your account only if you say yes to moving them.
- Changes to a draft made without an account that haven't reached us yet stay in your browser. After a day they are no longer used, and they are deleted the next time you open that app there.
- After you sign out, the names of your files and of files shared with you stay in this browser until you clear its data; nobody can open the files with them.
- Files on a host you run yourself are stored there, not with us. Only webhooks sent through our relay wait on our servers, for up to three days.

## Why we use it

To run Alto for you, keep it secure, fix it, and answer you. In the EEA, the UK and Switzerland, our legal bases are:

- **Contract:** your account, files, drafts without an account, connections, agents and notices. Without them we can't give you Alto.
- **Legitimate interests:** logs, error reports, timings, sign-in records and what we keep of a deleted account, to keep Alto safe and working. Emails you send us, to answer you and to have a record of what you asked. During the developer preview also your Discord ID and what we keep with it, so that nobody makes many Alto accounts and the people who try Alto can tell us what breaks.
- **Consent:** connections and notifications you turn on, which you can turn off again. Discord isn't one of them: you can leave our server, but then you can't use Alto signed in.
- **Legal obligation:** when the law makes us keep or hand over something.

We don't make automated decisions about you that have legal or similarly serious effects.

## Who else gets it

**Companies that run Alto for us**

- Cloudflare hosts Alto and the sign-in site, their storage and Alto's logs, and sends our sign-in emails.
- Neon, part of Databricks, hosts the sign-in database.
- AI coding tools, from companies such as Anthropic, help us find and fix bugs. They can process error reports, logs, timings and emails you send us, and help us answer you.
- Google hosts our email.
- Backblaze stores backups of our error reports, timings and email, encrypted so that it can't read them.

**Services you choose**

- AI: requests go to the provider whose key you added: Anthropic, or OpenAI or Google through the AI Gateway app. Alto passes them on and keeps no copy. An app may keep its own.
- Voice: transcription uses your browser's speech recognition, which may send audio to the browser's maker, or ElevenLabs if you pick it.
- Connections: GitHub, your Atmosphere server, and any server you add receive the requests apps make through them.
- Notifications travel, encrypted, through your browser's push service, such as Apple's or Google's.

**Discord, during the developer preview.** It learns that you connected your Discord account to Alto. While you use Alto signed in, we ask it from time to time whether that account is still in our server. We don't give it your Alto name or email.

**People you share with.** They see the file, and your name, picture and handle. Someone who runs Alto can add a person too, under the rule in “Security, and who can read your files”. You get a notice and can remove them. The file's owner sees which agents you let into it. Whoever added a server to it sees how often you used it, and when last. Anyone signed in to Alto who knows your handle can see your name and picture. A file you open to the web can be read by anyone. Some files have no owner: anyone with the link can read and change them.

**The law, or a new owner.** We hand over information when the law requires it, or to protect people or our rights. If Alto is sold or merged, your information may go with it, under this policy. For Google data, we would ask you first.

## Apps made by others

Anyone can make an app for Alto. We don't review them all. An app you use gets an ID for you that other apps don't see, your role in the file, and everything in the files you use with it. Once you add it, or join, share or click in one of its files, it also gets your name, picture and handle. It gets the same about others who are or were in that file. Exceptions: apps that knew you before December 23, 2026 have your Alto ID, name, picture and handle, and if you fork an app with one of your files, both can know you by the same ID. It gets more only if you allow it, such as using your AI key or GitHub. Alto doesn't give apps your email address or your keys.

An app can send what it reads to its own servers or to others. App info shows which websites its backend may reach. What its maker does with your information is covered by their policy, not this one.

## Google data

Alto's Mail and Calendar apps can read your Gmail and the calendars of the Google accounts you connect. Mail only reads. Calendar only reads too, until you let it change an account's events; then it changes them only when you press for it.

- **What is used:** your messages and labels, or your events, and your Google email address. They are used only to show you your mail and calendar, to search them, and to change an event when you press for it.
- **What is stored:** Google's access tokens, encrypted, in your Mail or Calendar file. Mail also keeps up to 500 messages and 40 lists you opened, encrypted, so they open fast and offline. Some of it is kept in your browser as well. Calendar doesn't keep your events on our servers.
- **Who sees it:** only you, in the app. Agents can't read it. It passes through Cloudflare, which hosts Alto, and goes to no one else.
- **How to end it:** sign out in the app. That asks Google to end the access, and deletes the mail kept on our servers. Deleting the file for good does the same. Removing Alto in your Google account ends the access, but doesn't delete the kept mail.

The use of information received from Google Workspace scopes will adhere to the [Google User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements. We don't use it for ads, don't sell it, and don't use it to create, train or improve AI models. Nobody here reads it, unless you ask us to look at something specific, it is needed for security, or the law requires it.

## Security, and who can read your files

Connections to Alto are encrypted. Credentials for your connections, your Anthropic key in Settings, and Google tokens and kept mail are also encrypted before we store them, with a key we hold. Keys you add to the AI Gateway app don't have that extra layer yet.

The people who run Alto can technically reach what is on our servers. Our rule is to look at your content only when you ask us to, when it is needed to fix or protect Alto, or when the law requires it.

No service is perfectly secure. If a breach affects your information, we will tell you and the authorities when the law requires it.

## Where it is

We are in the United States, and so is our sign-in database. Files in Alto's cloud are usually stored in a Cloudflare data center near where they were created, which can be in another country. By using Alto you send information to a US company. Our terms with Cloudflare include the EU's standard contractual clauses. Ask us if you want a copy.

## How long we keep it

- **Files, connections and settings:** until you delete them or your account. A file you handed over belongs to its new owner and stays when you close your account, with what you wrote in it. A file you share with an editor can go to them when your account is deleted, instead of being deleted: Close account shows what becomes of each file, and lets you have it deleted.
- **Drafts without an account:** until 24 hours after they were last open, up to 7 days longer while a page stays open.
- **Files in Trash:** 30 days, then they are deleted. You can also delete them at once.
- **What only you can see in a file,** such as changes you haven't committed in Forge: until you commit or discard it, the file is deleted for good, or you delete your account. If you are taken off the file, for 30 more days. The file's owner and editors can't see it.
- **Files without an owner:** deleted after 90 days without anyone opening them.
- **The code for something you removed from Home:** as long as your account, with the time you removed it.
- **Apps you publish:** for good, also after you delete your account, since other people's files run on them. You can take them out of the store.
- **Short notes:** which browser you decided a permission in, about an hour, and when, 30 days; which browser made a new file, about a week.
- **A handle you gave up:** for good, so that nobody else can take it.
- **That you were on someone's file:** your name and picture, as long as the file or until you delete your account, also after you leave, so that what you wrote there keeps its author.
- **Which Alto accounts a Discord account was used for:** 30 days after it was last connected to that account, also if you delete your Alto account.
- **Agent sessions:** until 30 days after they end, in Trash. You can also delete them at once.
- **Server logs:** up to 7 days.
- **Error reports:** as long as they help us fix or recognize a problem. There is no fixed date.
- **Timings:** up to 90 days, and longer in our backups.
- **Emails you send us:** as long as we need them. There is no fixed date.
- **Your account and sign-in records:** as long as you have the account.
- **After your account is deleted:** for 6 months its Alto ID, when it was deleted, what couldn't be, and whether we closed it ourselves for breaking our terms, so that we can delete old data that comes back. If we couldn't delete something or end a connection, we keep all this past the 6 months, until that is settled. For good, a code made from your handle, so that nobody else can take it. For good, our record of sharing changes made by the people who run Alto, with the Alto IDs in it. If your sign-in account is deleted too, our log keeps its ID and the date for good. When we delete an account, the person who does it keeps a list of which shared file went to whom, until the deletion has been checked, for at most 30 days.

Deleted data, drafts without an account too, can stay in Cloudflare's and Neon's recovery history for up to 30 days, and error reports, timings and emails in our backups for more than a year. Copies others made of a file you shared are theirs.

## Cookies

Alto uses cookies for signing in and keeping that safe, and to remember a draft you made without an account. None are for ads or analytics. The draft's cookie holds a random number, and ends 48 hours after you last opened a draft. Alto uses your browser's storage for settings, apps and offline use. We don't track you across other websites, so we don't respond to Do Not Track signals.

## Your choices and rights

In Alto you can delete files, remove connections and keys, sign out agents, turn off notifications, and change your handle.

We can't tell which draft without an account is yours. Delete it yourself in the browser that made it, or let it end after a day.

Email [privacy@assistant-ui.com](mailto:privacy@assistant-ui.com) to get a copy of your information, correct it, move it, limit or object to how we use it, or delete your account. We may check that it is you. We answer within a month, or tell you if we need more time. We delete an account 30 days after you ask; until then you can change your mind. Your sign-in account also works for assistant-ui's other products, so tell us if you want to keep that part.

If you are in the EEA, the UK or Switzerland, you can also complain to your data protection authority. If you live in California or another US state with a privacy law, you can ask for the same things, use someone you authorize to ask for you, and appeal if we say no. We don't sell your personal information or share it for cross-site advertising, and we won't treat you worse for asking.

## Children

Alto is for people 16 and older. If you think a younger child has an account, tell us and we will delete it.

## Changes

If we change this policy, we change the date at the top. If a change matters, we tell you in Alto or by email before it takes effect.

## Contact

AgentbaseAI Inc., 580 Howard St, Suite 201, San Francisco, CA 94105, United States. [privacy@assistant-ui.com](mailto:privacy@assistant-ui.com)
