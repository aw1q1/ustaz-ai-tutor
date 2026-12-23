# أستاذ AI: مدرّس بالصوت + سبورة

مدرس بيكلمك بالصوت (عربي مصري والمصطلحات بالإنجليزي)، بيشرح من ملفات المادة بتاعتك، بيكتب ويرسم على سبورة وهو بيتكلم، وتقدر تقاطعه في أي وقت.
مبني على Gemini Live API (`gemini-live-1`).

## التشغيل (أول مرة)

1. هات مفتاح من https://aistudio.google.com/apikey (من حساب Google اللي عليه الاشتراك).
2. انسخ `.env.example` لملف اسمه `.env` وحط المفتاح فيه:
   ```
   GEMINI_API_KEY=AIza...
   ```
   (أو سيبه وحط المفتاح من ⚙️ الإعدادات جوه البرنامج.)
3. دبل كليك على `start.bat` (أو `node server.js`) وافتح http://localhost:5173 في Chrome أو Edge.
4. ارفع ملفات المادة (PDF / PowerPoint / Word / txt)، ودوس **📞 ابدأ المكالمة**، واسمح للمايك.

> استخدم سماعات عشان صوت الأستاذ مايرجعش للمايك ويقاطع نفسه.

## الاستخدام

- **اتكلم على طول**: لو اتكلمت وهو بيشرح، هيسكت ويرد عليك.
- **الأزرار السريعة**: "مش فاهم، بسّطها"، "ارسمهالي"، "مثال"، "اسألني"، "لخّص".
- **▶ ابدأ منه** على أي ملف: يبدأ يشرح الملف ده من الأول.
- اضغط على اسم الملف تفتحه، و **اشرحلي الصفحة دي** يشرح صفحة معينة (وبيشوف الرسومات اللي فيها).
- **وضع الجلسة**: شرح / أسئلة / مراجعة وامتحان (أسئلة اختيارات على السبورة).
- **💾 حفظ الملخص**: ينزّل السبورة كلها + المصطلحات + المحادثة كملف HTML.
- `M` يقفل/يفتح المايك.
- كل مادة ليها ملفاتها وسبورتها ومحادثتها، وبتتحفظ على جهازك.

## لو الصوت/اللهجة مش مظبوطة

من ⚙️ الإعدادات: جرّب أصوات تانية (Charon, Puck, Kore, Fenrir, Orus...)، ولغة الصوت `ar` أو `ar-EG` أو تلقائي.

## تجربة سريعة من الـ terminal

```
node tools/live-test.mjs "اشرحلي يعني إيه polymorphism"
```
بيطبع رد الأستاذ والـ tool calls، وبيحفظ الصوت في `tools/answer.wav` عشان تسمع جودة العربي.

## Files

- `index.html`, `css/style.css`: UI (RTL)
- `js/live-client.js`: Gemini Live WebSocket client
- `js/audio.js`, `js/worklets/*`: mic 16 kHz capture, 24 kHz gapless playback, instant flush on barge-in
- `js/materials.js`: PDF/PPTX/DOCX text extraction, BM25 search, PDF page rendering
- `js/whiteboard.js`, `js/tools.js`: board renderer + function declarations
- `js/prompt.js`: system instruction (Egyptian Arabic, English terms, grounding)
- `server.js`: tiny static server; serves the `.env` key to localhost only
