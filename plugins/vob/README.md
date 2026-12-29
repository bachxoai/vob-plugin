# vob

Claude Code plugin for vob, a vocabulary learning app. It
declares vob's MCP server, carries six skills and adds the `/vob-dash` pane to learn in the terminal:
words, CSV import, study sessions, tests, exercise sets, the public word store, progress and settings.

Tested with Claude Code 2.1.358.

## Install

```
claude plugin marketplace add bachxoai/vob-plugin
claude plugin install vob@vob
```

1. Set `server_url` in `/plugin` → vob → configure. Copy the MCP address from the guide page of the
   vob website (`https://<domain>/mcp`).
2. Sign in: `/mcp` → vob → Authenticate (OAuth).
3. Run `/vob-dash`. Keys `1`-`8` switch tabs, arrows move, Enter selects, Esc closes.

If you added the server by hand before (`claude mcp add ... vob`), remove it with
`claude mcp remove vob`, so that there is only one.

## Skills

Work the agent does. The pane puts the command in the prompt and closes; press Enter to run it.

| Command | What it does |
|---|---|
| `/vob:add-word` | Add words from the conversation |
| `/vob:enrich-word` | Fill in the missing fields of a word |
| `/vob:make-questions` | Write the E9 and E11 questions of a session or test |
| `/vob:grade-answers` | Grade written answers, then suggest words |
| `/vob:conversation` | Practise a session's words in a conversation |
| `/vob:create-set` | Create an exercise set |

## Differences from the website

- Import cannot overwrite a word or choose per row; a duplicate choice applies to the whole file.
  Fix an invalid row by editing the file and previewing again.
- A public word shows at most 10 meanings, and definitions in lists are cut at 200 characters.
- A study session in the pane is kept in memory. When the mod reloads (or Claude Code restarts), the
  questions waiting to be asked again are lost.
- Tests are not created here, as on the website.
