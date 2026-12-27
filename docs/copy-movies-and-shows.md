# Movies-and-shows wording (CAS-2344)

`T(key)` in `app_template.html` (`WORDING` table) returns the flag-off text when `SHOWS_ENABLED` is false and the
flag-on text when it is true. Only these keys use it; all other wording is a plain edit.

| Key | Flag off (today) | Flag on |
|---|---|---|
| `tagline` (splash, `#splashTag`) | Your movie search engine | Your movie and TV watching engine |
| `welcome_lead` (onboarding welcome) | Cascade brings cinema, rentals and your streaming services together, and scores every film on your taste. | Cascade brings cinema, rentals and your streaming services together, and scores every movie and show on your taste. |
| `who_partner` (onboarding "Who watches" row) | My partner | I watch with a partner |
| `who_kids` (onboarding "Who watches" row) | Young kids | I watch with young kids |
| `find_hint` (Database search placeholder) | Title, actor, director | Search movies and shows by title, actor, director or creator |
| `about_lead` (About page, first sentence, CAS-2351) | Cascade follows movies through cinema, rental and streaming, and tells you when one reaches a place you watch. | Cascade follows movies and shows through cinema, rental and streaming, and tells you when one reaches a place you watch. |
| `taste_sub` (Taste subtitle) | What your ratings say you go for. Every Wow, Enjoyed, So-so, Disliked and Never moves it. | Built from your ratings of movies and shows |

Not keyed:

- Database result count: `findCountText` (CAS-2347) already says `10 results · 8 movies · 2 shows`.
- Sign-up offer line: no line naming what members get exists in the app today, so there is nothing to key.
- Splash descriptive line ("Cinema, rentals and your streaming services, in one place.") names neither movies nor films, so it is unchanged.

## Alert emails and push (CAS-2352, `monitor/`)

"film(s)" → "movie(s)" in every email and push string, always. General text follows the server-side flag
`app_config.shows_enabled` (read by `monitor.shows.flag_on`); single-title lines name the title's own type.

| String | Flag off | Flag on |
|---|---|---|
| Digest intro (`_digest_header`), N ≥ 2 | N movies for you today | N movies and shows for you today |
| Digest intro, one title | 1 movie for you today | 1 movie / 1 show for you today (the title's own type) |
| Batch headline and push title (`headline_for`), N ≥ 2 | Cascade found N movies for you | Cascade found N movies and shows for you |
| Batch headline and push title, one title | Cascade found 1 movie for you | Cascade found 1 movie / 1 show for you |
| Day-7 recap section | Movies you switched an alert on for | same |
| Day-7 recap change line | …the bell on a movie for a single movie. | same |
| Streaming Analysis tip | …carry the movies you most want to watch… | same |
| Invite email fallback title | a movie | same |
| Push title, movie "announced" | New movie match from Cascade | same |
| Push title, show moments (`SHOW_PUSH_LEAD`) | (no show alerts) | New show: / Show premiere: / New season of / New season dated: / New show on your service: / Show leaving: / Show ended: + title |
