
require("dotenv").config();

const express = require("express");
const { GoogleGenAI } = require("@google/genai");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: "8mb" }));
app.use(express.static(__dirname));

const ai = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY
    })
  : null;

app.get("/api/status", (req, res) => {
  res.json({
    ok: Boolean(ai),
    server: true,
    provider: "Gemini"
  });
})

async function askAI(instructions, text) {
  if (!ai) {
    throw new Error("مفتاح Gemini غير موجود في ملف .env");
  }

  if (!text || typeof text !== "string") {
    throw new Error("النص المرسل فارغ");
  }

  if (text.length > 100000) {
    throw new Error("النص طويل جدًا، قسميه إلى أجزاء أصغر");
  }

  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: process.env.GEMINI_MODEL || "gemini-2.5-flash",
        contents: text,
        config: {
          systemInstruction: instructions
        }
      });

      if (!response.text) {
        throw new Error("Gemini لم يُنشئ نتيجة");
      }

      return response.text;

    } catch (error) {
      const temporaryError =
        error.status === 503 ||
        error.code === 503 ||
        /503|UNAVAILABLE|high demand/i.test(error.message || "");

      if (!temporaryError || attempt === 4) {
        throw error;
      }

      console.log(`Gemini مشغول، إعادة المحاولة ${attempt}...`);

      await new Promise(resolve =>
        setTimeout(resolve, attempt * 3000)
      );
    }
  }
}

app.post("/api/summarize", async (req, res) => {
  try {
    const { text, instructions: extra } = req.body;

    if (!text || !text.trim()) {
      return res.status(400).json({ error: "محتوى الكتاب غير موجود" });
    }

    const prompt = `
أنت مساعد دراسي متخصص في تلخيص الكتب والمناهج باللغة العربية.

المصدر الأساسي:
النص المرسل إليك هو محتوى الكتاب الدراسي، ويجب الاعتماد عليه فقط.

تعليمات الطالبة:
${extra || "لخص محتوى الكتاب بالكامل."}

قواعد مهمة جدًا:
1. افهم تعليمات الطالبة وحدد الفصول المطلوب تلخيصها.
2. إذا كتبت "الفصل الأول كله" فهذا يعني تلخيص جميع محتويات الفصل الأول.
3. إذا استثنت موضوعًا بعلامة ❌ أو بعبارة "ما عدا"، فلا تضع هذا الموضوع في الملخص.
4. لا تلخص الفصول أو الموضوعات المستبعدة.
5. حافظ على التعريفات والمعلومات الأساسية والتفاصيل المهمة.
6. استخدم عناوين واضحة ونقاطًا منظمة.
7. لا تضف أي معلومات من خارج الكتاب.
8. لا تخترع محتوى غير موجود في النص.
9. إذا لم تجد فصلًا أو موضوعًا مطلوبًا، اذكر أنه لم يظهر في النص المرسل.
10. لا تطلب من الطالبة إعادة إرسال الكتاب.

اكتب الملخص باللغة العربية بشكل واضح ومناسب للمذاكرة والامتحان.
`;

    const result = await askAI(prompt, text);

    res.json({ result });

  } catch (error) {
    console.error("Summary Error:", error.message);
    res.status(500).json({ error: error.message });
  }
});


app.post("/api/quiz", async (req, res) => {
  try {
    const { text, extra } = req.body;

    if (!text || !text.trim()) {
      return res.status(400).json({
        error: "محتوى الدرس غير موجود"
      });
    }

    const instructions = `
أنت مدرس متخصص في إعداد اختبارات تفاعلية باللغة العربية.

أنشئ 10 أسئلة من النص المرسل فقط:
- 7 أسئلة اختيار من متعدد.
- 3 أسئلة صح أو غلط.

أرجع النتيجة بصيغة JSON فقط، دون أي كلام خارج JSON، بهذا الشكل:

{
  "questions": [
    {
      "type": "mcq",
      "question": "نص السؤال",
      "options": ["اختيار 1", "اختيار 2", "اختيار 3", "اختيار 4"],
      "answer": 0,
      "explanation": "توضيح الإجابة الصحيحة"
    },
    {
      "type": "tf",
      "question": "العبارة",
      "options": ["صح", "غلط"],
      "answer": 0,
      "explanation": "توضيح الإجابة الصحيحة"
    }
  ]
}

قواعد:
- answer هو رقم الاختيار الصحيح ويبدأ من صفر.
- في الصح والغلط: صفر تعني صح وواحد تعني غلط.
- اجعل الأسئلة متنوعة وغير مكررة.
- لا تضف معلومات من خارج النص.
- لا تكشف الإجابة داخل نص السؤال.
- استخدم لغة عربية واضحة.
- ${extra || "أنشئ اختبارًا شاملًا على النص."}
`;

    const raw = await askAI(instructions, text);

    const cleaned = raw
      .replace(/^```json\s*/i, "")
      .replace(/\s*```$/, "")
      .trim();

    const quiz = JSON.parse(cleaned);

    if (!Array.isArray(quiz.questions) || !quiz.questions.length) {
      throw new Error("لم يتم إنشاء أسئلة صحيحة");
    }

    res.json({ result: quiz });

  } catch (error) {
    console.error("Quiz Error:", error.message);

    res.status(500).json({
      error: "حدث خطأ أثناء إنشاء الاختبار: " + error.message
    });
  }
});


app.listen(PORT, () => {
  console.log("Khotwtak server running on port " + PORT);
});
