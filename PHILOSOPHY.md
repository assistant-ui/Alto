# Philosophy

Simon's goals for appOS, in his words. Agents: read this before working here; propose additions, don't edit his words.

Words in [brackets] fix a voice-transcription error.

## What it's for

> "What if installing [desktop] applications was as easy as downloading a file, as safe as browsing to a website, based on an open ecosystem, and compatible with all devices. That's the vision of [appOS]." (Nov 19, LIFE-1917)

> "We need to go back to owning our data. To owning our own software. To having everything be open source. To actually editing, like writing your own software. And forking and making our own versions of popular software. And with AI, we can do that. ... Building an app with AI has gotten really easy, but maintenance and running it has not." (Nov 19, LIFE-1917)

> "When we think about the good AI outcomes for humanity, we think about abundance. ... The cost of building has gone down dramatically. However, when I compare it to the cost of hosting apps and maintaining them, those costs haven't changed much." (Nov 18, LIFE-2680)

> "Over time, all single player apps seem to be moving towards open source, but we haven't seen the same movement in multiplayer apps yet. And the goal of [appOS] is to make the same move happen for multiplayer apps." (Nov 16, LIFE-2641)

> "I want to decentralize the web again, and I don't like how everything's turning into a walled garden and becoming super commercial ... I want open source to survive." (Nov 15, LIFE-2618)

## Self-hostable, not local-first

> "Whether the app is offline-first or local-first or online-only, I don't care. What I care more about is that the app is self-hostable. ... Self-hostability requires ... the infra should be simple." (Nov 15, LIFE-2613)

> "An app should continue working even if the person that created it goes away. ... I don't want to become the accidental SaaS for my friends." (Nov 15, LIFE-2613)

> "If you build apps not to serve millions of users, but to be self-hostable and run by a single user, you can simplify a lot of things in your programming model. You don't need massive databases. You need a single database per app instance. You don't need multi-threading." (Nov 18, LIFE-1880)

## An app is a file

> "By adopting web bundles, a real app with both its backend and its frontend, it's just a file. And so now, the thing that we've unlocked here is complete independence from the developer." (Nov 18, LIFE-2680)

> "Installing apps shouldn't exist as a concept. Instead, every app is just a URI kind of thing to a file. ... If someone sends me a file, I just open it, and I don't have to install the app." (Nov 16, LIFE-1691)

> "I want [appOS] to be a file-based OS. ... When I open [appOS] and I'm on my home screen, I should see files. Later we can add folders. But first of all, I see files." (Nov 19, LIFE-1932)

> "I want appOS to be app-centric for the time being. And then every app, when opened, can list the files that it has and where they're stored. And we're instead gonna build a Files app that lets you browse files based on hosts. ... Apps know better how to group and segment data across files." (Nov 20, LIFE-2060; this replaced the file-based home screen above)

## Malleable

> "Thanks to the web's insistence on shipping HTML, CSS, and JavaScript instead of compiled binaries, I can basically edit the artifacts of my apps most of the time. ... My coworker can build an app, and then I can go and extend upon it and build my own new versions of this on top of it." (Nov 18, LIFE-2680)

> "With malleable software, you don't want apps. You just want surfaces." (Nov 14, LIFE-1594)

## Web standards, nothing proprietary

> "My goal here is not to build a proprietary app ecosystem, but rather make it so that anyone can build an appOS, as long as they follow the standards that I lay out. And the standards that I lay out should be as uncontroversial as possible, which means on the web, I'm just using web bundles and signed web bundles." (Nov 16, LIFE-2636)

> "The moment you only use web standards, not even proprietary ones, ... build an ecosystem that runs everywhere, and your code never references your hosted service." (Nov 16, LIFE-2636)

> "WinterTC is already the perfect backend. You don't need something like Firebase, Supabase, or anything else. The web is enough." (Nov 18, LIFE-1880)

> "The only standard that can win is WinterTC. ... Otherwise, I tie the app format into a specific sync protocol, which I don't like." (Nov 16, LIFE-1691)

> "Maybe it's better to leave the app sync protocol to the app and just allow generic backends to be bundled? Users can include Statewire if they want." (Nov 16, LIFE-1672)

> "I don't think that anything should be called cloud. It sounds too proprietary." (Nov 20, LIFE-2053)

> "The web manifest is honestly a standard web app feature, right? So can we put that where it normally belongs?" (Nov 20, LIFE-2053)

## Minimal

> "I want to keep things simple and trimmed to a minimum." (Nov 19, LIFE-1886)

> "No backwards compat in appOS for now." (Nov 19, LIFE-1886)

> "[appOS] ecosystem should not have any accounts. ... Our example app has accounts, but I don't want it to be part of the spec." (Nov 19, LIFE-1919)

> "Auth is outside the system. ... You get roles and labels or claims, and the app can decide how to deal with the claims. But the assignment, the IAM, ... is handled by the platform." (Nov 19, LIFE-1885)

## Interconnected apps

> "I want to have multiple apps, and I want them to be interconnected. And it's kind of like the Ink & Switch dream. ... But a modern twist." (Nov 23, LIFE-2970)

> "Being able to build this [sort] of linked apps that worked on the same objects is a powerful idea. And I don't think one actor per object makes sense. I think objects live inside actors." (Nov 22, LIFE-2206)

> "I see a lot of [Ink & Switch]-style projects that try to create shared data types that are shared across apps. I honestly don't believe that much in this vision, because it's really hard for [standardization] efforts to happen, and I think apps will want to own their data structure." (Nov 16, LIFE-1672)

## Learn from the OSes before

> "I am going through the same design space that the developers of iOS, Android, macOS and all the others have. ... And I want to learn from these, because I think there's probably a lot of lessons there." (Nov 16, LIFE-2636)
