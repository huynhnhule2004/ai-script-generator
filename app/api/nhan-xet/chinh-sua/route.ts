import { NextRequest, NextResponse } from 'next/server';
import { COMMON_RULES } from '../rules';
import { generateWithFallback, GeminiTimeoutError } from '../gemini';

// Rewriting a full feedback letter can take longer than the 10s serverless default
export const maxDuration = 60;

type ChatTurn = { role: 'user' | 'assistant'; text: string };

const EDIT_RULES = `${COMMON_RULES}

NHIỆM VỤ HIỆN TẠI: CHỈNH SỬA một bản nhận xét ĐÃ CÓ theo yêu cầu của giáo viên.
- Chỉ sửa đúng những chỗ giáo viên yêu cầu. Mọi phần khác GIỮ NGUYÊN TỪNG CHỮ, kể cả lời chào,
  khối link, câu Compass, đoạn kết, thứ tự mục và các dòng trống.
- Nếu yêu cầu nhắc tới một học sinh, chỉ sửa phần nhận xét của học sinh đó.
- Nếu giáo viên cung cấp thông tin mới (ví dụ con đã tiến bộ ở điểm nào) thì dùng thông tin đó;
  vẫn KHÔNG bịa thêm sự việc, điểm số, tên hay link không có trong bản nhận xét hoặc yêu cầu.
- Vẫn tuân thủ toàn bộ quy tắc văn phong và định dạng ở trên.
- Nếu yêu cầu không rõ hoặc không liên quan tới bản nhận xét, giữ nguyên bản nhận xét và hỏi lại
  giáo viên trong phần "reply".

ĐỊNH DẠNG TRẢ LỜI: một đối tượng JSON duy nhất, không kèm chữ nào khác:
{"reply": "1-2 câu ngắn cho giáo viên biết đã sửa gì (hoặc câu hỏi lại)", "document": "TOÀN BỘ bản nhận xét sau khi sửa"}`;

export async function POST(req: NextRequest) {
  try {
    const { apiKey, document, instruction, history } = await req.json();

    if (!apiKey || typeof apiKey !== 'string' || apiKey.trim().length === 0) {
      return NextResponse.json(
        { error: 'Bạn chưa nhập Gemini API Key. Vui lòng nhập API Key để sử dụng dịch vụ.' },
        { status: 401 }
      );
    }
    if (typeof document !== 'string' || !document.trim()) {
      return NextResponse.json({ error: 'Chưa có bản nhận xét để chỉnh sửa.' }, { status: 400 });
    }
    if (typeof instruction !== 'string' || !instruction.trim()) {
      return NextResponse.json({ error: 'Bạn chưa nhập yêu cầu chỉnh sửa.' }, { status: 400 });
    }

    // Recent turns give the model context for follow-ups like "ngắn hơn nữa"
    const turns: ChatTurn[] = Array.isArray(history)
      ? history
          .filter(
            (t): t is ChatTurn =>
              t && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string'
          )
          .slice(-8)
      : [];
    const historyBlock = turns.length
      ? turns.map((t) => `${t.role === 'user' ? 'Giáo viên' : 'Trợ lý'}: ${t.text}`).join('\n')
      : '(chưa có)';

    const userContent = `BẢN NHẬN XÉT HIỆN TẠI (có thể giáo viên đã tự sửa tay, coi đây là bản chuẩn):
<<<
${document}
>>>

CÁC LƯỢT TRAO ĐỔI TRƯỚC:
${historyBlock}

YÊU CẦU CHỈNH SỬA MỚI CỦA GIÁO VIÊN:
${instruction.trim()}`;

    const raw = await generateWithFallback(apiKey, EDIT_RULES, userContent, {
      responseMimeType: 'application/json',
    });

    let reply = '';
    let text = '';
    try {
      const parsed = JSON.parse(raw.replace(/^```(?:json)?\s*|\s*```$/g, ''));
      reply = typeof parsed.reply === 'string' ? parsed.reply.trim() : '';
      text = typeof parsed.document === 'string' ? parsed.document.trim() : '';
    } catch {
      // Model ignored the JSON format — treat the whole answer as the revised document
      text = raw.trim();
    }

    if (!text) {
      return NextResponse.json(
        { error: 'AI không trả về bản nhận xét đã sửa. Vui lòng thử diễn đạt yêu cầu lại.' },
        { status: 502 }
      );
    }

    return NextResponse.json({ text, reply: reply || 'Em đã chỉnh sửa xong theo yêu cầu ạ.' });
  } catch (error) {
    if (error instanceof GeminiTimeoutError) {
      return NextResponse.json(
        { error: 'Google AI phản hồi quá chậm nên chưa sửa xong. Vui lòng gửi lại yêu cầu.' },
        { status: 504 }
      );
    }
    console.error('API Chinh Sua Nhan Xet Error:', error);
    const errorMsg =
      error instanceof Error ? error.message : 'Đã xảy ra lỗi trong quá trình chỉnh sửa nhận xét.';
    return NextResponse.json({ error: errorMsg }, { status: 500 });
  }
}
