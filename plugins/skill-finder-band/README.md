# skill-finder-band

The Claude Code plugin behind [Skill Finder](../../README.md): the tip card above the chat box and the side panel.

- **Tip card**: as you type, up to 3 matching commands appear above the chat box. Press one to put it in front of your message; **Hide** closes it for that message.
- **Side panel** (`/skill-finder-panel`), in four tabs:
  - **For you**: what this project recommends, how heavy your setup is, picks for this project with **Use it** and **Add to this project**, and the commands you use most.
  - **Commands**: every command with what it does and how often you use it. Filter by **Never used** or **Only when typed**, and turn your own skills off or on.
  - **Plugins**: switch plugins on and off, then **Apply now**.
  - **Apps**: connected apps, their status, and the fix when one needs you.

The panel opens by itself only the first time, or when the project recommends plugins you don't have. `/skill-finder-panel on` keeps it open in every chat; `/skill-finder-panel off` or its close mark hides it.

The skill-finder skill ships inside this plugin (`skills/skill-finder`). Install steps are in the [main README](../../README.md#install). Tests: `claude plugin test plugins/skill-finder-band`.

App logos come from [Simple Icons](https://simpleicons.org) (CC0 1.0). They are their owners' trademarks, shown only to name each app.
