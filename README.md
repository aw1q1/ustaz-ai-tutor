# أستاذ · Ustaz

A tutor you talk to. It speaks Egyptian Arabic, keeps the technical terms in English, teaches from your own lecture files, and draws on a chalkboard while it explains. Interrupt it whenever you like.

![The chalkboard during a lesson on SQL JOINs](docs/lesson.png)

The page opens with a one-minute lesson recorded from a real call, so you can see it work before you get a key.

## Run it

You need [Node.js](https://nodejs.org) 22 or newer. There is nothing to install.

```
git clone https://github.com/aw1q1/ustaz-ai-tutor.git
cd ustaz-ai-tutor
node server.js
```

Open http://localhost:5173 in Chrome or Edge. On Windows you can double-click `start.bat`.

For your own lessons, get a key from [Google AI Studio](https://aistudio.google.com/apikey), copy `.env.example` to `.env` and put the key there. Use headphones, or the tutor may hear itself and stop.

## What it does

- Reads PDF, PowerPoint, Word and text files in the browser, and teaches only from them unless you allow more. When something is not in your files, it says so.
- Writes headings, terms, steps, tables, code and equations, and draws diagrams and sketches line by line, in time with the voice.
- Stops talking the moment you speak.
- Asks multiple-choice questions and reacts to your answer.
- Keeps each course's files, board and conversation on your computer, and exports the lesson as one HTML page.

## How it works

The browser holds a WebSocket to the Gemini Live API. The microphone goes up as 16 kHz audio and the voice comes back at 24 kHz. The board is fourteen functions the model can call.

**Keeping the board in time.** The model sends audio faster than anyone can listen, so a drawing would appear seconds before the sentence about it. Each board call waits until the audio queued ahead of it has been played. If you interrupt, the queue is dropped.

**Keeping the key private.** The key stays in `.env`. The local server trades it for a token that opens one session and expires after two hours, and only the token reaches the page. The server answers only to `localhost` and never serves hidden files.

**A tutor that went quiet.** In the first three recorded lessons, the tutor drew on the board and said nothing in 6 of 15 turns. Board calls are answered silently so they don't cut the voice, and the model was treating that as the end of its turn. The prompt now asks for speech in every turn, and a check notices a silent turn and asks for the explanation out loud. The next three complete lessons had no silent turns. That is a small sample, so the check stays in the app.

**Reading mixed text.** "LEFT JOIN مع شرط إن order_id يكون NULL" is an Arabic sentence that starts in English. Browsers pick the direction from the first letter and get it wrong, so the board counts letters instead.

## Limits

- It needs an internet connection, and a live call uses your own Gemini quota.
- Scanned files with no text layer can't be read. The file list warns you about them.
- Tested in Edge on Windows. Safari and phones have only been checked for layout.
- It can be wrong. Check anything important against your lecture.

## Tests

`npm test` covers the server, file search in Arabic and English, the tools, the prompt and the repairs above.

`npm run record` records a new demo lesson (uses your key).

## بالعربي

أستاذ بيشرحلك بالمصري من ملفات مادتك، وبيكتب ويرسم على السبورة وهو بيتكلم. لو مش فاهم، قاطعه وقول «ارسمهالي».

1. نزّل [Node.js](https://nodejs.org) (نسخة 22 أو أحدث) وافتح `start.bat`.
2. اتفرج على الدرس المتسجل، ده مش محتاج مفتاح.
3. عشان تذاكر من ملفاتك، هات مفتاح من [Google AI Studio](https://aistudio.google.com/apikey) وحطه في ملف `.env`.
4. ارفع الملفات، ودوس «ابدأ المكالمة». البس سماعات عشان صوته مايرجعش للمايك.

زرار `M` بيقفل المايك. ولو اللهجة مش عاجباك، غيّر الصوت أو لغته من الإعدادات.

## License

MIT. Made by [Aly Eisawy](https://eisawy.me).
