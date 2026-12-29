# Lowering the cost of hosting apps

You write a guest counter for the school festival. It works so well that ten other schools ask for a copy. Have you just volunteered to run a service for eleven schools?

```dock Open source, on my machine
Browser
VS Code
T3 Code
Cap
Ghostty
GIMP
```

Think of making a poster in GIMP. Your computer does the work and you choose where to save the picture. A developer can give you the program without taking on the job of storing every poster you make.

```dock Services
Social media
Gmail
Slack
Notion
Figma
Linear
Google Docs
Eight Sleep
Oura
```

Now put a volunteer at each entrance. Both need to see the same count. Sending them each a copy of the counter gives you two totals. Someone has to keep one shared record, decide who can change it and get updates to both doors.

## Who runs the counter?

In Alto, you send each school [the app](../02-apps-and-files/06-send-an-app.md). Each organizer creates a *Festival* file in Alto cloud and invites the volunteers to that file.

The app includes a small program called a [LiveWorker](../07-app-development/03-live-files.md). The host runs a separate one for each file. It keeps the count and checks who can add a guest. All eleven schools can use your code without sending you their attendance records.

Hosting still costs money. The difference is who takes it on. The schools use a host that can run their other apps too. You can spend next weekend adding an Undo button.

For a shared counter in the alpha, use Alto cloud. [Other hosts are experimental](../01-start-here/05-accounts.md#add-a-different-host). The local host, `altod`, is for one person.

[Try counting at two doors](../02-web-apps-as-files.md#two-doors-one-file).
