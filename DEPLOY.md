# Running the bot for real

A bot that only runs on the machine you started it on is a demo. This is how it runs somewhere that
stays up.

## What is already in the repo

- `Dockerfile` builds an image with node 22 and only what the bot needs: `bin`, `src`, `lib` and
  `examples/telegram_bot.moss`. There are no npm dependencies to install, so the build is a copy.
- `railway.json` tells Railway to build that Dockerfile and to restart the service when it exits with a
  failure, up to ten times.
- `.dockerignore` keeps the git history, the Rust engine, the tests and the benchmarks out of the image.

## What it needs from the outside

- `MOSS_BOT_TOKEN`: the bot token from @BotFather, set as a service variable. It is never written into
  the repo, the image or the logs. The program prints one line and exits when the variable is missing,
  so a wrong setting shows up immediately instead of polling with an empty token.

## The deploy, in order

1. Create a Railway project from this GitHub repo. Railway reads `railway.json` and builds the Dockerfile.
2. Add the `MOSS_BOT_TOKEN` variable to the service.
3. Deploy. The log should show `moss bot is listening; press ctrl-c to stop` and then stay quiet, because
   the bot only prints when it answers something or when a poll fails.
4. Send the bot a message and check the log for the `answered chat` line.

## What it costs

Railway bills memory at $10 per GB per month and CPU at $20 per vCPU per month, with egress at $0.05 per
GB (https://docs.railway.com/reference/pricing/plans).

Measured on this bot while it was polling: 71 MB of memory, and 0.15 CPU seconds over 361 seconds of
running, which is 0.04% of one vCPU.

- memory: 0.071 GB x $10 = $0.71 a month
- CPU: 0.0004 vCPU x $20 = $0.01 a month
- egress: a few megabytes of JSON a month, under a cent

About $0.72 a month. Railway's Free plan includes $5 of usage a month and needs no card, so this fits
inside it and costs nothing. Free-plan containers normally sleep after five to ten minutes without
outbound traffic, but a bot polling every ten seconds keeps itself awake, which is exactly the case
Railway describes for a worker polling a queue.

If Railway ever does sleep it, the next step is the Hobby plan: $5 a month including $5 of usage, which
is the same $5 whether the bot uses it or not.

## What is not here

The image is built by Railway, not on the machine this was written on, so the first real build is the
first test of the Dockerfile. Nothing has been deployed yet.
