import { RowDataPacket } from 'mysql2/promise';
import { pool } from '../../config/db';
import { awardRoomGameXpWithDailyCap } from '../../utils/studyRoomHelpers';
import { fetchQuestionMediaMap, QuestionMediaMeta } from '../../utils/questionMedia';

export type MiniGameType =
  | 'QUIZ_SPRINT'
  | 'TERM_GUESS'
  | 'REVERSE_PROOF_60S'
  | 'FLASHCARD_RACE';

export interface GameParticipantRef {
  memberId: number;
  userId: number;
  displayName: string;
  isAnonymous: boolean;
  avatarJson: Record<string, number> | null;
}

export interface BuiltinFlashcardDeck {
  id: string;
  title: string;
  subject: string;
  cards: Array<{ front: string; back: string }>;
}

export const BUILTIN_FLASHCARD_DECKS: BuiltinFlashcardDeck[] = [
  {
    id: 'builtin_math',
    title: 'Công thức Toán 10–12 cốt lõi',
    subject: 'Toán học',
    cards: [
      { front: 'Đạo hàm của hàm số $y = \\sin x$', back: '$y\' = \\cos x$' },
      { front: 'Đạo hàm của hàm số $y = \\ln x$ ($x > 0$)', back: '$y\' = \\frac{1}{x}$' },
      { front: 'Công thức nghiệm $\\Delta$ của $ax^2 + bx + c = 0$', back: '$\\Delta = b^2 - 4ac$' },
      { front: 'Định lý Côsin trong tam giác $ABC$', back: '$a^2 = b^2 + c^2 - 2bc\\cos A$' },
      { front: 'Nguyên hàm cơ bản của $\\int e^x\\,dx$', back: '$e^x + C$' },
      { front: 'Số tổ hợp chập $k$ của $n$ phần tử $C_n^k$', back: '$\\frac{n!}{k!(n-k)!}$' },
      { front: 'Thể tích khối chóp có diện tích đáy $B$, chiều cao $h$', back: '$V = \\frac{1}{3}Bh$' },
      { front: 'Hệ thức lượng cơ bản $\\sin^2 x + \\cos^2 x$', back: '$1$' },
    ],
  },
  {
    id: 'builtin_english',
    title: 'Từ vựng IELTS & THPT Quốc gia',
    subject: 'Tiếng Anh',
    cards: [
      { front: 'Resilient (adj)', back: 'Kiên cường, có khả năng phục hồi nhanh' },
      { front: 'Mitigate (v)', back: 'Giảm nhẹ, làm dịu bớt tác hại' },
      { front: 'Ubiquitous (adj)', back: 'Phổ biến khắp nơi, có mặt ở mọi chỗ' },
      { front: 'Synthesize (v)', back: 'Tổng hợp thông tin từ nhiều nguồn' },
      { front: 'Unprecedented (adj)', back: 'Chưa từng có tiền lệ' },
      { front: 'Substantial (adj)', back: 'Đáng kể, lớn về mức độ hoặc số lượng' },
      { front: 'Alleviate (v)', back: 'Làm giảm bớt (khó khăn, đau đớn)' },
      { front: 'Pragmatic (adj)', back: 'Thực tế, chú trọng tính ứng dụng' },
    ],
  },
  {
    id: 'builtin_science',
    title: 'Định luật Vật Lý – Hóa Học GDPT 2018',
    subject: 'Lý – Hóa',
    cards: [
      { front: 'Định luật II Newton về lực và gia tốc', back: '$\\vec{F} = m\\vec{a}$' },
      { front: 'Định luật Ôm cho đoạn mạch chỉ có điện trở $R$', back: '$I = \\frac{U}{R}$' },
      { front: 'Công thức tính công cơ học khi lực hợp góc $\\alpha$', back: '$A = F \\cdot s \\cdot \\cos\\alpha$' },
      { front: 'Thể tích 1 mol khí ở điều kiện chuẩn (25°C, 1 bar)', back: '$24{,}79\\text{ lít}$' },
      { front: 'Giá trị pH của dung dịch trung tính ở 25°C', back: '$\\text{pH} = 7$' },
      { front: 'Công thức bảo toàn động lượng hệ kín', back: '$\\vec{p}_1 + \\vec{p}_2 = \\text{hằng số}$' },
      { front: 'Phản ứng este hóa tạo ra sản phẩm chính nào?', back: 'Este và nước ($\\text{H}_2\\text{O}$)' },
      { front: 'Công thức liên hệ chu kỳ $T$ và tần số $f$', back: '$T = \\frac{1}{f}$' },
    ],
  },
];

interface TermBankItem {
  term: string;
  aliases: string[];
  subject: string;
  hints: [string, string, string];
}

// Ngân hàng 48 thuật ngữ chuẩn GDPT 2018 (Toán, Lý, Hóa, Sinh, Sử, Tiếng Anh)
export const GDPT_TERM_BANK: TermBankItem[] = [
  // TOÁN HỌC (10)
  {
    term: 'Đạo hàm',
    aliases: ['dao ham', 'derivative'],
    subject: 'Toán học',
    hints: [
      'Khái niệm giải tích đo tốc độ biến thiên tức thời của một hàm số.',
      'Về mặt hình học, giá trị của nó tại một điểm bằng hệ số góc tiếp tuyến.',
      'Ký hiệu thường gặp là f\'(x) hoặc dy/dx.',
    ],
  },
  {
    term: 'Tích phân',
    aliases: ['tich phan', 'integral'],
    subject: 'Toán học',
    hints: [
      'Công cụ giải tích dùng để tính diện tích hình phẳng giới hạn bởi đường cong.',
      'Là phép toán ngược của việc lấy đạo hàm trên một đoạn [a, b].',
      'Ký hiệu có dấu chữ S kéo dài đi kèm cận dưới a và cận trên b.',
    ],
  },
  {
    term: 'Vectơ',
    aliases: ['vecto', 'vector', 'vec to'],
    subject: 'Toán học',
    hints: [
      'Đối tượng hình học được xác định bởi cả độ lớn lẫn hướng.',
      'Trong Vật Lý dùng để biểu diễn lực, vận tốc và gia tốc.',
      'Biểu diễn bằng một đoạn thẳng có mũi tên ở đầu, như AB có mũi tên trên.',
    ],
  },
  {
    term: 'Logarit',
    aliases: ['logarit', 'logarithm', 'log'],
    subject: 'Toán học',
    hints: [
      'Phép toán ngược của phép lũy thừa với cơ số dương khác 1.',
      'Dùng để tìm số mũ x khi biết a^x = b.',
      'Ký hiệu phổ biến là log_a(b) hoặc ln(x).',
    ],
  },
  {
    term: 'Tiệm cận',
    aliases: ['tiem can', 'asymptote'],
    subject: 'Toán học',
    hints: [
      'Đường thẳng mà đồ thị hàm số tiến lại ngày càng gần nhưng thường không chạm tới ở vô cực.',
      'Trong khảo sát hàm phân thức thường có dạng đứng, ngang hoặc xiên.',
      'Xác định bằng giới hạn lim khi x tiến tới vô cùng hoặc điểm làm mẫu bằng 0.',
    ],
  },
  {
    term: 'Xác suất',
    aliases: ['xac suat', 'probability'],
    subject: 'Toán học',
    hints: [
      'Con số nằm trong đoạn [0, 1] đo khả năng xảy ra của một biến cố.',
      'Theo định nghĩa cổ điển bằng số kết quả thuận lợi chia cho không gian mẫu.',
      'Ký hiệu thường là P(A).',
    ],
  },
  {
    term: 'Cấp số cộng',
    aliases: ['cap so cong'],
    subject: 'Toán học',
    hints: [
      'Dãy số trong đó hiệu của hai số hạng liên tiếp luôn không đổi.',
      'Hằng số chênh lệch giữa hai số liên tiếp được gọi là công sai d.',
      'Công thức số hạng tổng quát: u_n = u_1 + (n - 1)d.',
    ],
  },
  {
    term: 'Cấp số nhân',
    aliases: ['cap so nhan'],
    subject: 'Toán học',
    hints: [
      'Dãy số mà kể từ số hạng thứ hai, mỗi số bằng số đứng trước nhân với một hằng số.',
      'Hằng số không đổi trong dãy được gọi là công bội q.',
      'Công thức tổng quát: u_n = u_1 * q^(n - 1).',
    ],
  },
  {
    term: 'Định lý Pytago',
    aliases: ['dinh ly pytago', 'pytago', 'pythagore', 'pitago'],
    subject: 'Toán học',
    hints: [
      'Hệ thức nổi tiếng gắn liền với tam giác vuông từ thời Hy Lạp cổ đại.',
      'Liên hệ trực tiếp giữa độ dài hai cạnh góc vuông và cạnh huyền.',
      'Công thức quen thuộc: a^2 + b^2 = c^2.',
    ],
  },
  {
    term: 'Parabol',
    aliases: ['parabol', 'parabola'],
    subject: 'Toán học',
    hints: [
      'Đường cong hình học là quỹ đạo của vật ném xiên khi bỏ qua sức cản không khí.',
      'Là đồ thị của hàm số bậc hai y = ax^2 + bx + c (a khác 0).',
      'Có một trục đối xứng thẳng đứng đi qua đỉnh.',
    ],
  },

  // VẬT LÝ (9)
  {
    term: 'Quán tính',
    aliases: ['quan tinh', 'inertia'],
    subject: 'Vật Lý',
    hints: [
      'Tính chất của mọi vật có xu hướng bảo toàn vận tốc cả về hướng và độ lớn.',
      'Đại lượng đặc trưng cho mức độ của tính chất này là khối lượng m.',
      'Là nội dung trung tâm của Định luật I Newton.',
    ],
  },
  {
    term: 'Động lượng',
    aliases: ['dong luong', 'momentum'],
    subject: 'Vật Lý',
    hints: [
      'Đại lượng vectơ đặc trưng cho khả năng truyền chuyển động khi va chạm.',
      'Được bảo toàn trong một hệ cô lập (hệ kín).',
      'Tính bằng tích của khối lượng và vận tốc: p = m.v.',
    ],
  },
  {
    term: 'Cộng hưởng',
    aliases: ['cong huong', 'resonance'],
    subject: 'Vật Lý',
    hints: [
      'Hiện tượng biên độ dao động cưỡng bức tăng đột ngột đến giá trị cực đại.',
      'Xảy ra khi tần số ngoại lực tuần hoàn bằng tần số riêng của hệ.',
      'Lý do khiến đoàn quân không được đi đều bước qua cầu treo.',
    ],
  },
  {
    term: 'Khúc xạ ánh sáng',
    aliases: ['khuc xa anh sang', 'khuc xa'],
    subject: 'Vật Lý',
    hints: [
      'Hiện tượng tia sáng bị gãy khúc tại mặt phân cách giữa hai môi trường trong suốt khác nhau.',
      'Giải thích vì sao chiếc đũa cắm trong cốc nước trông như bị gãy.',
      'Tuân theo định luật Snell với chiết suất n1.sin(i) = n2.sin(r).',
    ],
  },
  {
    term: 'Giao thoa sóng',
    aliases: ['giao thoa song', 'giao thoa'],
    subject: 'Vật Lý',
    hints: [
      'Sự tổng hợp của hai sóng kết hợp trong không gian tạo nên cực đại và cực tiểu xen kẽ.',
      'Thí nghiệm nổi tiếng của Young với hai khe hẹp chứng minh tính chất sóng của ánh sáng.',
      'Tạo ra các vân sáng và vân tối cách đều nhau trên màn.',
    ],
  },
  {
    term: 'Cảm ứng điện từ',
    aliases: ['cam ung dien tu'],
    subject: 'Vật Lý',
    hints: [
      'Hiện tượng xuất hiện dòng điện trong mạch kín khi từ thông qua mạch biến thiên.',
      'Nguyên lý hoạt động cốt lõi của máy phát điện xoay chiều.',
      'Gắn liền với định luật Faraday và quy tắc xác định chiều của Lenz.',
    ],
  },
  {
    term: 'Quang điện',
    aliases: ['quang dien', 'hien tuong quang dien'],
    subject: 'Vật Lý',
    hints: [
      'Hiện tượng ánh sáng có bước sóng thích hợp làm bật electron ra khỏi bề mặt kim loại.',
      'Albert Einstein đã giải thích thành công bằng thuyết lượng tử ánh sáng.',
      'Cơ sở vật lý của pin mặt trời và tế bào quang điện.',
    ],
  },
  {
    term: 'Từ trường',
    aliases: ['tu truong', 'magnetic field'],
    subject: 'Vật Lý',
    hints: [
      'Dạng vật chất tồn tại xung quanh nam châm hoặc dòng điện.',
      'Biểu hiện cụ thể bằng lực tác dụng lên kim nam châm đặt trong nó.',
      'Đặc trưng bằng vectơ cảm ứng từ B có đơn vị Tesla (T).',
    ],
  },
  {
    term: 'Điện trở',
    aliases: ['dien tro', 'resistance'],
    subject: 'Vật Lý',
    hints: [
      'Đại lượng đặc trưng cho mức độ cản trở dòng điện của một vật dẫn.',
      'Tỷ số giữa hiệu điện thế U và cường độ dòng điện I theo định luật Ôm.',
      'Đơn vị đo là Ôm (Ω).',
    ],
  },

  // HÓA HỌC (8)
  {
    term: 'Oxi hóa khử',
    aliases: ['oxi hoa khu', 'phan ung oxi hoa khu', 'redox'],
    subject: 'Hóa Học',
    hints: [
      'Loại phản ứng hóa học luôn có sự thay đổi số oxi hóa của ít nhất một nguyên tố.',
      'Bản chất là quá trình chuyển giao electron giữa chất khử và chất oxi hóa.',
      'Quy tắc nhớ nhanh: "Khử cho - O nhận".',
    ],
  },
  {
    term: 'Chất xúc tác',
    aliases: ['chat xuc tac', 'xuc tac', 'catalyst'],
    subject: 'Hóa Học',
    hints: [
      'Chất làm tăng tốc độ phản ứng hóa học bằng cách hạ năng lượng hoạt hóa.',
      'Khối lượng và bản chất hóa học của nó không bị tiêu hao sau phản ứng.',
      'Trong cơ thể sống, enzyme đóng vai trò tương tự chất này.',
    ],
  },
  {
    term: 'Đồng phân',
    aliases: ['dong phan', 'isomer'],
    subject: 'Hóa Học',
    hints: [
      'Các hợp chất hữu cơ khác nhau nhưng có cùng công thức phân tử.',
      'Khác nhau về cấu tạo hóa học hoặc cách sắp xếp nguyên tử trong không gian.',
      'Ví dụ kinh điển: C2H6O có thể là etanol hoặc đimetyl ete.',
    ],
  },
  {
    term: 'Liên kết cộng hóa trị',
    aliases: ['lien ket cong hoa tri', 'cong hoa tri'],
    subject: 'Hóa Học',
    hints: [
      'Loại liên kết hóa học thường hình thành giữa các nguyên tử phi kim.',
      'Được tạo nên nhờ một hay nhiều cặp electron dùng chung.',
      'Xuất hiện trong phân tử H2, H2O, CO2 và hầu hết hợp chất hữu cơ.',
    ],
  },
  {
    term: 'Điện phân',
    aliases: ['dien phan', 'electrolysis'],
    subject: 'Hóa Học',
    hints: [
      'Quá trình oxi hóa - khử xảy ra trên bề mặt các điện cực khi có dòng điện một chiều đi qua.',
      'Dùng trong công nghiệp để điều chế nhôm từ quặng boxit nóng chảy.',
      'Gồm hai cực catot (cực âm) và anot (cực dương).',
    ],
  },
  {
    term: 'Polime',
    aliases: ['polime', 'polymer'],
    subject: 'Hóa Học',
    hints: [
      'Hợp chất có phân tử khối rất lớn do nhiều mắt xích nhỏ liên kết với nhau tạo nên.',
      'Được tổng hợp chủ yếu bằng phản ứng trùng hợp hoặc trùng ngưng.',
      'Ví dụ quen thuộc: PE, PVC, tinh bột, xenlulozơ.',
    ],
  },
  {
    term: 'Chuẩn độ',
    aliases: ['chuan do', 'titration'],
    subject: 'Hóa Học',
    hints: [
      'Phương pháp phân tích định lượng xác định nồng độ dung dịch chưa biết.',
      'Thực hiện bằng cách nhỏ từ từ dung dịch chuẩn từ buret cho tới điểm tương đương.',
      'Thường dùng chất chỉ thị màu như phenolphtalein để nhận biết điểm dừng.',
    ],
  },
  {
    term: 'Este',
    aliases: ['este', 'ester'],
    subject: 'Hóa Học',
    hints: [
      'Hợp chất hữu cơ tạo thành khi thay nhóm -OH ở axit cacboxylic bằng nhóm -OR\'.',
      'Nhiều hợp chất loại này có mùi thơm đặc trưng của hoa quả chín.',
      'Thủy phân trong môi trường kiềm gọi là phản ứng xà phòng hóa.',
    ],
  },

  // SINH HỌC (7)
  {
    term: 'Quang hợp',
    aliases: ['quang hop', 'photosynthesis'],
    subject: 'Sinh Học',
    hints: [
      'Quá trình sinh lý sử dụng năng lượng ánh sáng để tổng hợp chất hữu cơ từ CO2 và nước.',
      'Diễn ra chủ yếu tại bào quan lục lạp của thực vật xanh.',
      'Giải phóng khí O2 duy trì sự sống trên Trái Đất.',
    ],
  },
  {
    term: 'Nguyên phân',
    aliases: ['nguyen phan', 'mitosis'],
    subject: 'Sinh Học',
    hints: [
      'Hình thức phân chia tế bào giúp cơ thể đa bào lớn lên và thay thế tế bào già.',
      'Từ 1 tế bào mẹ (2n) tạo ra 2 tế bào con có bộ nhiễm sắc thể giống hệt nhau (2n).',
      'Gồm 4 kỳ liên tiếp: Kì đầu, Kì giữa, Kì sau, Kì cuối.',
    ],
  },
  {
    term: 'Giảm phân',
    aliases: ['giam phan', 'meiosis'],
    subject: 'Sinh Học',
    hints: [
      'Hình thức phân bào xảy ra ở tế bào sinh dục chín để tạo giao tử.',
      'Từ 1 tế bào lưỡng bội (2n) tạo ra 4 tế bào con đơn bội (n).',
      'Có hiện tượng tiếp hợp và trao đổi chéo tạo biến dị tổ hợp.',
    ],
  },
  {
    term: 'Phiên mã',
    aliases: ['phien ma', 'transcription'],
    subject: 'Sinh Học',
    hints: [
      'Quá trình tổng hợp phân tử ARN dựa trên mạch khuôn của ADN.',
      'Enzyme chủ chốt tham gia quá trình này là ARN pôlimeraza.',
      'Diễn ra trong nhân tế bào ở sinh vật nhân thực trước bước dịch mã.',
    ],
  },
  {
    term: 'Đột biến gen',
    aliases: ['dot bien gen', 'gene mutation'],
    subject: 'Sinh Học',
    hints: [
      'Những biến đổi nhỏ trong cấu trúc của gen liên quan đến một hoặc một số cặp nuclêôtit.',
      'Gồm các dạng thay thế, thêm hoặc mất cặp nuclêôtit.',
      'Là nguồn nguyên liệu sơ cấp chủ yếu cho quá trình tiến hóa.',
    ],
  },
  {
    term: 'Chọn lọc tự nhiên',
    aliases: ['chon loc tu nhien', 'natural selection'],
    subject: 'Sinh Học',
    hints: [
      'Cơ chế tiến hóa do Charles Darwin đề xuất trong tác phẩm Nguồn gốc các loài.',
      'Giữ lại những cá thể có kiểu hình thích nghi tốt với môi trường và đào thải cá thể kém thích nghi.',
      'Quy định chiều hướng tiến hóa của sinh giới.',
    ],
  },
  {
    term: 'Hệ sinh thái',
    aliases: ['he sinh thai', 'ecosystem'],
    subject: 'Sinh Học',
    hints: [
      'Bao gồm quần xã sinh vật và sinh cảnh (môi trường vô sinh) tác động qua lại với nhau.',
      'Có dòng năng lượng đi qua chuỗi và lưới thức ăn.',
      'Ví dụ: rừng mưa nhiệt đới, rạn san hô, đồng cỏ.',
    ],
  },

  // LỊCH SỬ (7)
  {
    term: 'Cách mạng tháng Tám',
    aliases: ['cach mang thang tam', 'cach mang thang 8'],
    subject: 'Lịch Sử',
    hints: [
      'Cuộc Tổng khởi nghĩa toàn dân diễn ra nhanh chóng và thắng lợi vào mùa thu năm 1945.',
      'Chấm dứt hơn 80 năm ách thống trị thực dân và chế độ phong kiến ở Việt Nam.',
      'Dẫn tới sự ra đời của nước Việt Nam Dân chủ Cộng hòa ngày 2/9/1945.',
    ],
  },
  {
    term: 'Điện Biên Phủ',
    aliases: ['dien bien phu', 'chien dich dien bien phu'],
    subject: 'Lịch Sử',
    hints: [
      'Chiến dịch lịch sử kéo dài 56 ngày đêm "khoét núi, ngủ hầm, mưa dầm, cơm vắt" năm 1954.',
      'Chiến thắng "lừng lẫy năm châu, chấn động địa cầu" của quân dân Việt Nam.',
      'Buộc thực dân Pháp ký Hiệp định Giơnevơ chấm dứt chiến tranh Đông Dương.',
    ],
  },
  {
    term: 'Hiệp định Paris',
    aliases: ['hiep dinh paris', 'hiep dinh pari'],
    subject: 'Lịch Sử',
    hints: [
      'Văn kiện ngoại giao được ký kết vào ngày 27/1/1973 sau gần 5 năm đàm phán.',
      'Buộc Hoa Kỳ công nhận độc lập, chủ quyền, thống nhất và toàn vẹn lãnh thổ Việt Nam.',
      'Tạo bước ngoặt "đánh cho Mỹ cút" tiến tới đại thắng mùa Xuân 1975.',
    ],
  },
  {
    term: 'Chiến tranh Lạnh',
    aliases: ['chien tranh lanh', 'cold war'],
    subject: 'Lịch Sử',
    hints: [
      'Tình trạng đối đầu căng thẳng về chính trị, quân sự, kinh tế giữa hai phe XHCN và TBCN.',
      'Kéo dài từ sau Thế chiến II (1947) đến khi Liên Xô tan rã năm 1991.',
      'Không có xung đột quân sự trực tiếp giữa Mỹ và Liên Xô nhưng gây chạy đua vũ trang.',
    ],
  },
  {
    term: 'Công cuộc Đổi mới',
    aliases: ['cong cuoc doi moi', 'doi moi', 'doi moi 1986'],
    subject: 'Lịch Sử',
    hints: [
      'Đường lối cải cách toàn diện được đề ra tại Đại hội Đảng lần thứ VI (12/1986).',
      'Chuyển từ nền kinh tế tập trung bao cấp sang kinh tế hàng hóa nhiều thành phần.',
      'Đưa Việt Nam thoát khỏi khủng hoảng kinh tế - xã hội và hội nhập quốc tế.',
    ],
  },
  {
    term: 'ASEAN',
    aliases: ['asean', 'hiep hoi cac quoc gia dong nam a'],
    subject: 'Lịch Sử',
    hints: [
      'Tổ chức hợp tác khu vực được thành lập tại Băng Cốc ngày 8/8/1967.',
      'Ban đầu gồm 5 nước sáng lập, nay phát triển thành cộng đồng 10 quốc gia Đông Nam Á.',
      'Việt Nam chính thức gia nhập tổ chức này vào tháng 7/1995.',
    ],
  },
  {
    term: 'Cách mạng công nghiệp',
    aliases: ['cach mang cong nghiep', 'industrial revolution'],
    subject: 'Lịch Sử',
    hints: [
      'Bước nhảy vọt vĩ đại về lực lượng sản xuất khởi nguồn từ nước Anh thế kỷ XVIII.',
      'Gắn liền với phát minh máy hơi nước của James Watt ở giai đoạn đầu.',
      'Trải qua 4 giai đoạn lớn tới thời đại AI và kết nối vạn vật 4.0 ngày nay.',
    ],
  },

  // TIẾNG ANH & NGỮ PHÁP (7)
  {
    term: 'Metaphor',
    aliases: ['metaphor', 'an du'],
    subject: 'Tiếng Anh',
    hints: [
      'A figure of speech comparing two unlike things WITHOUT using "like" or "as".',
      'Example: "Time is a thief" or "The classroom was a zoo".',
      'Biện pháp tu từ ẩn dụ trong tiếng Anh (bắt đầu bằng chữ M).',
    ],
  },
  {
    term: 'Synonym',
    aliases: ['synonym', 'tu dong nghia'],
    subject: 'Tiếng Anh',
    hints: [
      'A word or phrase that has the same or nearly the same meaning as another word.',
      'Example: "Happy" and "Joyful", or "Big" and "Enormous".',
      'Từ đồng nghĩa trong tiếng Anh (đối lập với Antonym).',
    ],
  },
  {
    term: 'Passive Voice',
    aliases: ['passive voice', 'passive', 'cau bi dong'],
    subject: 'Tiếng Anh',
    hints: [
      'Grammatical structure where the subject receives the action rather than doing it.',
      'Always formed with a form of "be" + Past Participle (V3/ed).',
      'Câu bị động trong tiếng Anh (ví dụ: "The essay was written by Lan").',
    ],
  },
  {
    term: 'Conditional',
    aliases: ['conditional', 'cau dieu kien', 'conditional sentence'],
    subject: 'Tiếng Anh',
    hints: [
      'Sentence type expressing a hypothetical situation and its possible consequence.',
      'Usually starts with "If", "Unless", or uses inversion like "Had I known...".',
      'Câu điều kiện (loại 0, 1, 2, 3) trong tiếng Anh.',
    ],
  },
  {
    term: 'Collocation',
    aliases: ['collocation', 'cum tu co dinh'],
    subject: 'Tiếng Anh',
    hints: [
      'A natural combination of words that native speakers frequently use together.',
      'Example: "make a decision" (not "do a decision"), "heavy rain" (not "strong rain").',
      'Cụm từ kết hợp tự nhiên rất hay thi trong IELTS & THPTQG (bắt đầu bằng chữ C).',
    ],
  },
  {
    term: 'Phrasal Verb',
    aliases: ['phrasal verb', 'cum dong tu'],
    subject: 'Tiếng Anh',
    hints: [
      'A verb combined with a preposition or adverb that creates a new idiomatic meaning.',
      'Example: "give up", "look forward to", "run out of".',
      'Cụm động từ trong tiếng Anh.',
    ],
  },
  {
    term: 'Gerund',
    aliases: ['gerund', 'danh dong tu'],
    subject: 'Tiếng Anh',
    hints: [
      'The -ing form of a verb that functions grammatically as a noun.',
      'Example: "Swimming is good for your health" or "She enjoys reading".',
      'Danh động từ trong tiếng Anh (bắt đầu bằng chữ G).',
    ],
  },
];

const WORD_CHAIN_SEEDS = [
  'education',
  'science',
  'knowledge',
  'student',
  'horizon',
  'creative',
  'energy',
  'balance',
  'wisdom',
  'discovery',
];

const FALLBACK_QUIZ_QUESTIONS = [
  {
    id: -1,
    content: 'Đạo hàm của hàm số $y = x^3 - 3x^2 + 2$ là biểu thức nào?',
    options: ['$y\' = 3x^2 - 6x$', '$y\' = 3x^2 - 3x$', '$y\' = x^2 - 6x$', '$y\' = 3x^2 + 6x$'],
    correctAnswer: '$y\' = 3x^2 - 6x$',
    explanation: 'Áp dụng công thức $(x^n)\' = n x^{n-1}$, ta có $y\' = 3x^2 - 6x$.',
    skillTag: 'Đạo hàm cơ bản',
  },
  {
    id: -2,
    content: 'Theo định luật II Newton, biểu thức liên hệ giữa lực tổng hợp $\\vec{F}$, khối lượng $m$ và gia tốc $\\vec{a}$ là:',
    options: ['$\\vec{F} = m\\vec{a}$', '$\\vec{F} = \\frac{m}{\\vec{a}}$', '$\\vec{a} = m\\vec{F}$', '$\\vec{F} = \\frac{1}{2}m\\vec{a}^2$'],
    correctAnswer: '$\\vec{F} = m\\vec{a}$',
    explanation: 'Gia tốc của vật cùng hướng với lực tác dụng và có độ lớn tỉ lệ thuận với lực, tỉ lệ nghịch với khối lượng.',
    skillTag: 'Động lực học',
  },
  {
    id: -3,
    content: 'Choose the closest synonym of the word **"mitigate"**:',
    options: ['Alleviate', 'Aggravate', 'Complicate', 'Accelerate'],
    correctAnswer: 'Alleviate',
    explanation: '"Mitigate" và "alleviate" đều mang nghĩa làm giảm nhẹ mức độ nghiêm trọng.',
    skillTag: 'Từ vựng THPTQG',
  },
  {
    id: -4,
    content: 'Ở điều kiện chuẩn ($25^\\circ\\text{C}$, $1\\text{ bar}$), thể tích của $1\\text{ mol}$ khí bất kỳ bằng bao nhiêu?',
    options: ['$24{,}79\\text{ lít}$', '$22{,}4\\text{ lít}$', '$25{,}0\\text{ lít}$', '$18{,}0\\text{ lít}$'],
    correctAnswer: '$24{,}79\\text{ lít}$',
    explanation: 'Theo chương trình GDPT 2018, thể tích mol khí ở điều kiện chuẩn (25°C, 1 bar) là 24,79 lít.',
    skillTag: 'Hóa học đại cương',
  },
  {
    id: -5,
    content: 'Giá trị của biểu thức $\\sin^2 35^\\circ + \\cos^2 35^\\circ$ bằng:',
    options: ['$1$', '$0$', '$\\frac{1}{2}$', '$\\sqrt{2}$'],
    correctAnswer: '$1$',
    explanation: 'Với mọi góc $\\alpha$, luôn có hằng đẳng thức lượng giác cơ bản $\\sin^2\\alpha + \\cos^2\\alpha = 1$.',
    skillTag: 'Lượng giác',
  },
];

function normalizeTextForCompare(str: string): string {
  return String(str || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export interface RoomGameScoreEntry {
  memberId: number;
  displayName: string;
  isAnonymous: boolean;
  score: number;
  streak: number;
  correctCount: number;
  xpAwarded?: number;
}

export interface RoomGamePublicState {
  gameId: string;
  roomCode: string;
  type: MiniGameType;
  status: 'LOBBY' | 'SPINNING' | 'PLAYING' | 'INTERMISSION' | 'ENDED';
  startedByMemberId: number;
  roundIndex: number;
  totalRounds: number;
  phaseEndsAt: number | null;
  serverTimestamp: number;
  scores: RoomGameScoreEntry[];
  // Payload đặc thù cho từng game (tuyệt đối không chứa user_id thật!)
  quiz?: {
    questionContent: string;
    options: string[];
    skillTag: string | null;
    media?: QuestionMediaMeta[];
    answeredMemberIds: number[];
    correctAnswer?: string;
    explanation?: string | null;
  };
  termGuess?: {
    subMode: 'HINTS' | 'WORD_CHAIN';
    // Chế độ 3 gợi ý
    subject?: string;
    hintsRevealed?: string[];
    hintLevel?: number; // 1..3
    solvedByMemberId?: number | null;
    solvedByName?: string | null;
    revealedTerm?: string;
    recentGuesses?: Array<{ memberId: number; displayName: string; guess: string; correct: boolean }>;
    // Chế độ Nối từ Tiếng Anh
    currentWord?: string;
    requiredStartChar?: string;
    usedWords?: string[];
    currentTurnMemberId?: number | null;
    currentTurnName?: string | null;
    chainLength?: number;
    lastMoveNote?: string | null;
  };
  reverseProof?: {
    subPhase: 'LOBBY' | 'SPINNING' | 'TOPIC_INPUT' | 'SPEAKING' | 'RESULT';
    raisedHandMemberIds: number[];
    wheelCandidates: Array<{ memberId: number; displayName: string }>;
    wheelAngle: number;
    speakerMemberId: number | null;
    speakerName: string | null;
    topic: string;
    summaryText: string;
    understoodMemberIds: number[];
    peerTotal: number;
    passed?: boolean;
  };
  flashcard?: {
    deckTitle: string;
    front: string;
    options: string[];
    answeredMemberIds: number[];
    correctBack?: string;
  };
  xpRewards?: Array<{
    memberId: number;
    displayName: string;
    xpAdded: number;
    capped: boolean;
  }>;
}

interface InternalRoomGameRuntime {
  roomCode: string;
  publicState: RoomGamePublicState;
  memberToUser: Map<number, number>;
  timers: NodeJS.Timeout[];
  // Internal hidden game data
  quizQuestions?: Array<{
    id: number;
    content: string;
    options: string[];
    correctAnswer: string;
    explanation: string | null;
    skillTag: string | null;
    media?: QuestionMediaMeta[];
  }>;
  quizAnsweredThisRound?: Set<number>;
  termItems?: TermBankItem[];
  wordChainOrder?: number[];
  wordChainIndex?: number;
  flashcardItems?: Array<{
    front: string;
    correctBack: string;
    options: string[];
  }>;
  flashcardAnsweredThisRound?: Set<number>;
}

export class RoomMiniGameManager {
  private games = new Map<string, InternalRoomGameRuntime>();
  private onBroadcast: (roomCode: string, event: string, payload: unknown) => void;
  private getRoomParticipants: (roomCode: string) => GameParticipantRef[];

  constructor(
    onBroadcast: (roomCode: string, event: string, payload: unknown) => void,
    getRoomParticipants: (roomCode: string) => GameParticipantRef[]
  ) {
    this.onBroadcast = onBroadcast;
    this.getRoomParticipants = getRoomParticipants;
  }

  public getPublicState(roomCode: string): RoomGamePublicState | null {
    const rt = this.games.get(roomCode.toUpperCase());
    if (!rt) return null;
    rt.publicState.serverTimestamp = Date.now();
    return rt.publicState;
  }

  public hasActiveGame(roomCode: string): boolean {
    const rt = this.games.get(roomCode.toUpperCase());
    return Boolean(rt && rt.publicState.status !== 'ENDED');
  }

  private clearTimers(rt: InternalRoomGameRuntime): void {
    for (const t of rt.timers) {
      clearTimeout(t);
      clearInterval(t);
    }
    rt.timers = [];
  }

  public clearRoomGame(roomCode: string): void {
    const code = roomCode.toUpperCase();
    const rt = this.games.get(code);
    if (rt) {
      this.clearTimers(rt);
      this.games.delete(code);
    }
  }

  public migrateRoomCode(oldCode: string, newCode: string): void {
    const oldUpper = oldCode.toUpperCase();
    const newUpper = newCode.toUpperCase();
    const rt = this.games.get(oldUpper);
    if (!rt) return;
    this.games.delete(oldUpper);
    rt.roomCode = newUpper;
    rt.publicState.roomCode = newUpper;
    this.games.set(newUpper, rt);
  }

  private broadcastState(rt: InternalRoomGameRuntime): void {
    rt.publicState.serverTimestamp = Date.now();
    rt.publicState.scores.sort((a, b) => b.score - a.score || b.correctCount - a.correctCount);
    this.onBroadcast(rt.roomCode, 'game:state', rt.publicState);
  }

  private ensureScoreEntry(
    rt: InternalRoomGameRuntime,
    participant: GameParticipantRef
  ): RoomGameScoreEntry {
    rt.memberToUser.set(participant.memberId, participant.userId);
    let entry = rt.publicState.scores.find((s) => s.memberId === participant.memberId);
    if (!entry) {
      entry = {
        memberId: participant.memberId,
        displayName: participant.displayName,
        isAnonymous: participant.isAnonymous,
        score: 0,
        streak: 0,
        correctCount: 0,
      };
      rt.publicState.scores.push(entry);
    }
    return entry;
  }

  public async startGame(
    roomCode: string,
    startedByMemberId: number,
    type: MiniGameType,
    options?: {
      gradeLevel?: number;
      subjectGradeId?: number;
      termSubMode?: 'HINTS' | 'WORD_CHAIN';
      deckId?: string | number;
      hostUserId?: number;
    }
  ): Promise<{ ok: boolean; error?: string; state?: RoomGamePublicState }> {
    const code = roomCode.toUpperCase();
    const existing = this.games.get(code);
    if (existing && existing.publicState.status !== 'ENDED') {
      return { ok: false, error: 'Đang có một Mini-game khác diễn ra trong phòng. Hãy kết thúc ván hiện tại trước.' };
    }
    if (existing) {
      this.clearTimers(existing);
      this.games.delete(code);
    }

    const participants = this.getRoomParticipants(code);
    const memberToUser = new Map<number, number>();
    const initialScores: RoomGameScoreEntry[] = participants.map((p) => {
      memberToUser.set(p.memberId, p.userId);
      return {
        memberId: p.memberId,
        displayName: p.displayName,
        isAnonymous: p.isAnonymous,
        score: 0,
        streak: 0,
        correctCount: 0,
      };
    });

    const gameId = `${type}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const rt: InternalRoomGameRuntime = {
      roomCode: code,
      memberToUser,
      timers: [],
      publicState: {
        gameId,
        roomCode: code,
        type,
        status: 'PLAYING',
        startedByMemberId,
        roundIndex: 0,
        totalRounds: 5,
        phaseEndsAt: null,
        serverTimestamp: Date.now(),
        scores: initialScores,
      },
    };

    if (type === 'QUIZ_SPRINT') {
      const questions = await this.loadQuizSprintQuestions(
        options?.gradeLevel,
        options?.subjectGradeId
      );
      rt.quizQuestions = questions;
      rt.publicState.totalRounds = questions.length;
      this.games.set(code, rt);
      this.startQuizRound(rt, 0);
      return { ok: true, state: rt.publicState };
    }

    if (type === 'TERM_GUESS') {
      const subMode = options?.termSubMode === 'WORD_CHAIN' ? 'WORD_CHAIN' : 'HINTS';
      if (subMode === 'HINTS') {
        const picked = shuffleArray(GDPT_TERM_BANK).slice(0, 5);
        rt.termItems = picked;
        rt.publicState.totalRounds = picked.length;
        this.games.set(code, rt);
        this.startTermHintRound(rt, 0);
      } else {
        const seedWord =
          WORD_CHAIN_SEEDS[Math.floor(Math.random() * WORD_CHAIN_SEEDS.length)];
        const order = participants.map((p) => p.memberId);
        if (!order.includes(startedByMemberId)) order.unshift(startedByMemberId);
        rt.wordChainOrder = order;
        rt.wordChainIndex = 0;
        const firstTurnMemberId = order[0] ?? startedByMemberId;
        const firstPlayer = participants.find((p) => p.memberId === firstTurnMemberId);
        rt.publicState.totalRounds = 15;
        rt.publicState.roundIndex = 0;
        rt.publicState.status = 'PLAYING';
        rt.publicState.phaseEndsAt = Date.now() + 12_000;
        rt.publicState.termGuess = {
          subMode: 'WORD_CHAIN',
          currentWord: seedWord,
          requiredStartChar: seedWord[seedWord.length - 1].toLowerCase(),
          usedWords: [seedWord],
          currentTurnMemberId: firstTurnMemberId,
          currentTurnName: firstPlayer?.displayName || 'Thành viên',
          chainLength: 0,
          lastMoveNote: `Từ khởi đầu: "${seedWord}"`,
        };
        this.games.set(code, rt);
        this.broadcastState(rt);
        this.scheduleWordChainTimeout(rt);
      }
      return { ok: true, state: rt.publicState };
    }

    if (type === 'REVERSE_PROOF_60S') {
      rt.publicState.status = 'LOBBY';
      rt.publicState.totalRounds = 1;
      rt.publicState.roundIndex = 0;
      rt.publicState.reverseProof = {
        subPhase: 'LOBBY',
        raisedHandMemberIds: [],
        wheelCandidates: participants.map((p) => ({
          memberId: p.memberId,
          displayName: p.displayName,
        })),
        wheelAngle: 0,
        speakerMemberId: null,
        speakerName: null,
        topic: '',
        summaryText: '',
        understoodMemberIds: [],
        peerTotal: Math.max(0, participants.length - 1),
      };
      this.games.set(code, rt);
      this.broadcastState(rt);
      return { ok: true, state: rt.publicState };
    }

    if (type === 'FLASHCARD_RACE') {
      const deck = await this.loadFlashcardDeck(options?.deckId, options?.hostUserId);
      if (!deck || deck.cards.length < 2) {
        return { ok: false, error: 'Bộ thẻ Flashcard cần tối thiểu 2 thẻ để bắt đầu.' };
      }
      const selectedCards = shuffleArray(deck.cards).slice(0, 6);
      const allBacks = deck.cards.map((c) => c.back);
      rt.flashcardItems = selectedCards.map((card) => {
        const distractors = shuffleArray(
          allBacks.filter((b) => normalizeTextForCompare(b) !== normalizeTextForCompare(card.back))
        ).slice(0, 3);
        const opts = shuffleArray([card.back, ...distractors]);
        return {
          front: card.front,
          correctBack: card.back,
          options: opts,
        };
      });
      rt.publicState.totalRounds = rt.flashcardItems.length;
      rt.publicState.flashcard = {
        deckTitle: deck.title,
        front: '',
        options: [],
        answeredMemberIds: [],
      };
      this.games.set(code, rt);
      this.startFlashcardRound(rt, 0);
      return { ok: true, state: rt.publicState };
    }

    return { ok: false, error: 'Loại Mini-game không được hỗ trợ.' };
  }

  public async stopGame(roomCode: string): Promise<void> {
    const code = roomCode.toUpperCase();
    const rt = this.games.get(code);
    if (!rt) return;
    if (rt.publicState.status !== 'ENDED') {
      await this.finishGame(rt, false);
    } else {
      this.clearTimers(rt);
      this.games.delete(code);
      this.onBroadcast(code, 'game:state', null);
    }
  }

  public async handleAction(
    roomCode: string,
    participant: GameParticipantRef,
    isHost: boolean,
    payload: { action?: string; [key: string]: unknown }
  ): Promise<{ ok: boolean; error?: string; feedback?: Record<string, unknown> }> {
    const code = roomCode.toUpperCase();
    const rt = this.games.get(code);
    if (!rt || rt.publicState.status === 'ENDED') {
      return { ok: false, error: 'Hiện chưa có Mini-game nào đang chạy.' };
    }

    const action = String(payload?.action || '').trim();
    const scoreEntry = this.ensureScoreEntry(rt, participant);

    // 1. QUIZ_SPRINT
    if (rt.publicState.type === 'QUIZ_SPRINT') {
      if (action === 'answer' && rt.publicState.status === 'PLAYING' && rt.quizQuestions) {
        if (!rt.quizAnsweredThisRound) rt.quizAnsweredThisRound = new Set();
        if (rt.quizAnsweredThisRound.has(participant.memberId)) {
          return { ok: false, error: 'Bạn đã chọn đáp án cho câu này rồi.' };
        }
        const q = rt.quizQuestions[rt.publicState.roundIndex];
        if (!q) return { ok: false, error: 'Câu hỏi không tồn tại.' };

        const chosen = String(payload.answer || '').trim();
        rt.quizAnsweredThisRound.add(participant.memberId);

        const isCorrect =
          normalizeTextForCompare(chosen) === normalizeTextForCompare(q.correctAnswer);
        let pointsAdded = 0;
        if (isCorrect) {
          const secLeft = rt.publicState.phaseEndsAt
            ? Math.max(0, Math.ceil((rt.publicState.phaseEndsAt - Date.now()) / 1000))
            : 0;
          scoreEntry.streak += 1;
          scoreEntry.correctCount += 1;
          pointsAdded = 100 + secLeft * 5 + Math.min(4, scoreEntry.streak - 1) * 25;
          scoreEntry.score += pointsAdded;
        } else {
          scoreEntry.streak = 0;
        }

        if (rt.publicState.quiz) {
          rt.publicState.quiz.answeredMemberIds = Array.from(rt.quizAnsweredThisRound);
        }
        this.broadcastState(rt);

        // Nếu mọi thành viên online đã trả lời xong -> chuyển nhanh sang tổng kết câu
        const onlineCount = Math.max(1, this.getRoomParticipants(code).length);
        if (rt.quizAnsweredThisRound.size >= onlineCount) {
          this.revealQuizRound(rt);
        }

        return {
          ok: true,
          feedback: { isCorrect, pointsAdded, streak: scoreEntry.streak },
        };
      }
      if (action === 'force_next' && isHost) {
        if (rt.publicState.status === 'PLAYING') {
          this.revealQuizRound(rt);
        } else if (rt.publicState.status === 'INTERMISSION') {
          await this.advanceQuizOrEnd(rt);
        }
        return { ok: true };
      }
    }

    // 2. TERM_GUESS
    if (rt.publicState.type === 'TERM_GUESS' && rt.publicState.termGuess) {
      if (rt.publicState.termGuess.subMode === 'HINTS') {
        if (action === 'guess' && rt.publicState.status === 'PLAYING' && rt.termItems) {
          const guessRaw = String(payload.guess || '').trim().slice(0, 80);
          if (!guessRaw) return { ok: false, error: 'Hãy nhập câu trả lời của bạn.' };
          const item = rt.termItems[rt.publicState.roundIndex];
          if (!item) return { ok: false, error: 'Vòng chơi không tồn tại.' };

          const normGuess = normalizeTextForCompare(guessRaw);
          const validTargets = [item.term, ...item.aliases].map(normalizeTextForCompare);
          const isCorrect = validTargets.includes(normGuess);

          const recent = rt.publicState.termGuess.recentGuesses || [];
          recent.unshift({
            memberId: participant.memberId,
            displayName: participant.displayName,
            guess: guessRaw,
            correct: isCorrect,
          });
          rt.publicState.termGuess.recentGuesses = recent.slice(0, 8);

          if (isCorrect) {
            const hintLevel = rt.publicState.termGuess.hintLevel || 1;
            const pts = hintLevel === 1 ? 100 : hintLevel === 2 ? 70 : 40;
            scoreEntry.score += pts;
            scoreEntry.correctCount += 1;
            scoreEntry.streak += 1;
            rt.publicState.termGuess.solvedByMemberId = participant.memberId;
            rt.publicState.termGuess.solvedByName = participant.displayName;
            this.revealTermHintRound(rt);
            return { ok: true, feedback: { isCorrect: true, pointsAdded: pts } };
          }

          this.broadcastState(rt);
          return { ok: true, feedback: { isCorrect: false, pointsAdded: 0 } };
        }
        if (action === 'force_next' && isHost) {
          if (rt.publicState.status === 'PLAYING') {
            this.revealTermHintRound(rt);
          } else if (rt.publicState.status === 'INTERMISSION') {
            await this.advanceTermHintOrEnd(rt);
          }
          return { ok: true };
        }
      } else {
        // WORD_CHAIN
        if (action === 'submit_word' && rt.publicState.status === 'PLAYING') {
          const tg = rt.publicState.termGuess;
          if (tg.currentTurnMemberId && tg.currentTurnMemberId !== participant.memberId) {
            return { ok: false, error: 'Chưa tới lượt của bạn!' };
          }
          const word = String(payload.word || '').trim().toLowerCase();
          if (!/^[a-z]{2,30}$/.test(word)) {
            return { ok: false, error: 'Từ Tiếng Anh phải gồm tối thiểu 2 chữ cái Latin (a-z).' };
          }
          if (tg.requiredStartChar && word[0] !== tg.requiredStartChar) {
            return {
              ok: false,
              error: `Từ mới phải bắt đầu bằng chữ "${tg.requiredStartChar.toUpperCase()}"!`,
            };
          }
          const used = tg.usedWords || [];
          if (used.includes(word)) {
            return { ok: false, error: `Từ "${word}" đã được dùng trong ván này rồi.` };
          }

          used.push(word);
          tg.usedWords = used;
          tg.currentWord = word;
          tg.requiredStartChar = word[word.length - 1];
          tg.chainLength = (tg.chainLength || 0) + 1;
          tg.lastMoveNote = `${participant.displayName} nối từ "${word}" (+20đ)`;

          scoreEntry.score += 20;
          scoreEntry.correctCount += 1;
          scoreEntry.streak += 1;

          rt.publicState.roundIndex = tg.chainLength;

          if (tg.chainLength >= rt.publicState.totalRounds) {
            await this.finishGame(rt, true);
            return { ok: true, feedback: { isCorrect: true, pointsAdded: 20 } };
          }

          // Chuyển lượt tiếp theo
          const liveParticipants = this.getRoomParticipants(code);
          const order = liveParticipants.length > 0
            ? liveParticipants.map((p) => p.memberId)
            : rt.wordChainOrder || [participant.memberId];
          rt.wordChainOrder = order;
          const currentPos = order.indexOf(participant.memberId);
          const nextPos = currentPos >= 0 ? (currentPos + 1) % order.length : 0;
          const nextMemberId = order[nextPos];
          const nextParticipant = liveParticipants.find((p) => p.memberId === nextMemberId);
          tg.currentTurnMemberId = nextMemberId;
          tg.currentTurnName = nextParticipant?.displayName || participant.displayName;
          rt.publicState.phaseEndsAt = Date.now() + 12_000;

          this.broadcastState(rt);
          this.scheduleWordChainTimeout(rt);
          return { ok: true, feedback: { isCorrect: true, pointsAdded: 20 } };
        }
        if (action === 'finish' && isHost) {
          await this.finishGame(rt, true);
          return { ok: true };
        }
      }
    }

    // 3. REVERSE_PROOF_60S
    if (rt.publicState.type === 'REVERSE_PROOF_60S' && rt.publicState.reverseProof) {
      const rp = rt.publicState.reverseProof;
      if (action === 'raise_hand' && rp.subPhase === 'LOBBY') {
        const idx = rp.raisedHandMemberIds.indexOf(participant.memberId);
        if (idx >= 0) {
          rp.raisedHandMemberIds.splice(idx, 1);
        } else {
          rp.raisedHandMemberIds.push(participant.memberId);
        }
        this.broadcastState(rt);
        return { ok: true };
      }

      if (action === 'spin' && isHost && rp.subPhase === 'LOBBY') {
        const online = this.getRoomParticipants(code);
        const poolCandidates =
          rp.raisedHandMemberIds.length > 0
            ? online.filter((p) => rp.raisedHandMemberIds.includes(p.memberId))
            : online;
        const candidates = poolCandidates.length > 0 ? poolCandidates : [participant];
        rp.wheelCandidates = candidates.map((c) => ({
          memberId: c.memberId,
          displayName: c.displayName,
        }));

        const chosenIdx = Math.floor(Math.random() * candidates.length);
        const chosen = candidates[chosenIdx];
        const segAngle = 360 / candidates.length;
        // Góc quay đồng bộ 5 vòng + vị trí chính giữa lát cắt
        rp.wheelAngle = 1800 + Math.round(360 - (chosenIdx * segAngle + segAngle / 2));
        rp.speakerMemberId = chosen.memberId;
        rp.speakerName = chosen.displayName;
        rp.subPhase = 'SPINNING';
        rt.publicState.status = 'SPINNING';
        rt.publicState.phaseEndsAt = Date.now() + 3200;
        this.broadcastState(rt);

        this.clearTimers(rt);
        const t = setTimeout(() => {
          if (!this.games.has(code)) return;
          rp.subPhase = 'TOPIC_INPUT';
          rt.publicState.status = 'PLAYING';
          rt.publicState.phaseEndsAt = null;
          this.broadcastState(rt);
        }, 3200);
        rt.timers.push(t);
        return { ok: true };
      }

      if (
        action === 'start_speaking' &&
        (rp.subPhase === 'TOPIC_INPUT' || rp.subPhase === 'SPINNING') &&
        (participant.memberId === rp.speakerMemberId || isHost)
      ) {
        const topic = String(payload.topic || '').trim().slice(0, 160);
        if (!topic) {
          return { ok: false, error: 'Hãy nhập ngắn gọn chủ đề bạn sắp giảng lại.' };
        }
        this.clearTimers(rt);
        rp.topic = topic;
        rp.subPhase = 'SPEAKING';
        rp.understoodMemberIds = [];
        const onlineCount = this.getRoomParticipants(code).length;
        rp.peerTotal = Math.max(0, onlineCount - 1);
        rt.publicState.status = 'PLAYING';
        rt.publicState.phaseEndsAt = Date.now() + 60_000;
        this.broadcastState(rt);

        const t = setTimeout(() => {
          void this.finalizeReverseProof(rt);
        }, 60_000);
        rt.timers.push(t);
        return { ok: true };
      }

      if (
        action === 'update_summary' &&
        rp.subPhase === 'SPEAKING' &&
        participant.memberId === rp.speakerMemberId
      ) {
        rp.summaryText = String(payload.summary || '').trim().slice(0, 600);
        this.broadcastState(rt);
        return { ok: true };
      }

      if (action === 'understood' && rp.subPhase === 'SPEAKING') {
        if (participant.memberId === rp.speakerMemberId) {
          return { ok: false, error: 'Bạn đang là người giảng bài.' };
        }
        if (!rp.understoodMemberIds.includes(participant.memberId)) {
          rp.understoodMemberIds.push(participant.memberId);
          scoreEntry.score += 20;
          scoreEntry.correctCount += 1;
          const speakerScore = rt.publicState.scores.find(
            (s) => s.memberId === rp.speakerMemberId
          );
          if (speakerScore) {
            speakerScore.score += 50;
          }
          const onlineCount = this.getRoomParticipants(code).length;
          rp.peerTotal = Math.max(1, onlineCount - 1);
          this.broadcastState(rt);
        }
        return { ok: true, feedback: { understoodCount: rp.understoodMemberIds.length } };
      }

      if (
        action === 'finish' &&
        rp.subPhase === 'SPEAKING' &&
        (isHost || participant.memberId === rp.speakerMemberId)
      ) {
        await this.finalizeReverseProof(rt);
        return { ok: true };
      }
    }

    // 4. FLASHCARD_RACE
    if (rt.publicState.type === 'FLASHCARD_RACE') {
      if (action === 'answer' && rt.publicState.status === 'PLAYING' && rt.flashcardItems) {
        if (!rt.flashcardAnsweredThisRound) rt.flashcardAnsweredThisRound = new Set();
        if (rt.flashcardAnsweredThisRound.has(participant.memberId)) {
          return { ok: false, error: 'Bạn đã chọn đáp án cho thẻ này rồi.' };
        }
        const card = rt.flashcardItems[rt.publicState.roundIndex];
        if (!card) return { ok: false, error: 'Thẻ không tồn tại.' };

        const chosen = String(payload.answer || '').trim();
        rt.flashcardAnsweredThisRound.add(participant.memberId);

        const isCorrect =
          normalizeTextForCompare(chosen) === normalizeTextForCompare(card.correctBack);
        let pointsAdded = 0;
        if (isCorrect) {
          const secLeft = rt.publicState.phaseEndsAt
            ? Math.max(0, Math.ceil((rt.publicState.phaseEndsAt - Date.now()) / 1000))
            : 0;
          scoreEntry.streak += 1;
          scoreEntry.correctCount += 1;
          pointsAdded = 100 + secLeft * 6 + Math.min(4, scoreEntry.streak - 1) * 20;
          scoreEntry.score += pointsAdded;
        } else {
          scoreEntry.streak = 0;
        }

        if (rt.publicState.flashcard) {
          rt.publicState.flashcard.answeredMemberIds = Array.from(rt.flashcardAnsweredThisRound);
        }
        this.broadcastState(rt);

        const onlineCount = Math.max(1, this.getRoomParticipants(code).length);
        if (rt.flashcardAnsweredThisRound.size >= onlineCount) {
          this.revealFlashcardRound(rt);
        }
        return { ok: true, feedback: { isCorrect, pointsAdded, streak: scoreEntry.streak } };
      }
      if (action === 'force_next' && isHost) {
        if (rt.publicState.status === 'PLAYING') {
          this.revealFlashcardRound(rt);
        } else if (rt.publicState.status === 'INTERMISSION') {
          await this.advanceFlashcardOrEnd(rt);
        }
        return { ok: true };
      }
    }

    return { ok: false, error: 'Hành động không hợp lệ ở trạng thái hiện tại.' };
  }

  private async loadQuizSprintQuestions(
    gradeLevel?: number,
    subjectGradeId?: number
  ): Promise<
    Array<{
      id: number;
      content: string;
      options: string[];
      correctAnswer: string;
      explanation: string | null;
      skillTag: string | null;
    }>
  > {
    try {
      const conditions: string[] = ["q.question_type = 'MCQ'", 'q.options_json IS NOT NULL'];
      const params: unknown[] = [];

      if (subjectGradeId && Number.isInteger(subjectGradeId)) {
        conditions.push('e.subject_grade_id = ?');
        params.push(subjectGradeId);
      } else if (gradeLevel && Number.isInteger(gradeLevel)) {
        conditions.push('sg.grade_level = ?');
        params.push(gradeLevel);
      }

      const [filtered] = await pool.query<RowDataPacket[]>(
        `SELECT q.id, q.content, q.options_json, q.correct_answer, q.explanation, q.skill_tag
         FROM questions q
         INNER JOIN exams e ON e.id = q.exam_id
         INNER JOIN subjects_grades sg ON sg.id = e.subject_grade_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY RAND()
         LIMIT 5`,
        params
      );

      let rows = filtered;
      if (rows.length < 5) {
        const [more] = await pool.query<RowDataPacket[]>(
          `SELECT q.id, q.content, q.options_json, q.correct_answer, q.explanation, q.skill_tag
           FROM questions q
           WHERE q.question_type = 'MCQ' AND q.options_json IS NOT NULL
           ORDER BY RAND()
           LIMIT 10`
        );
        const existingIds = new Set(rows.map((r) => Number(r.id)));
        for (const r of more) {
          if (rows.length >= 5) break;
          if (!existingIds.has(Number(r.id))) {
            rows.push(r);
            existingIds.add(Number(r.id));
          }
        }
      }

      const parsed: Array<{
        id: number;
        content: string;
        options: string[];
        correctAnswer: string;
        explanation: string | null;
        skillTag: string | null;
        media?: QuestionMediaMeta[];
      }> = [];

      const mediaMap = await fetchQuestionMediaMap(rows.map((r) => Number(r.id)));

      for (const r of rows) {
        let opts: string[] = [];
        if (Array.isArray(r.options_json)) {
          opts = r.options_json.map((x) => String(x));
        } else if (typeof r.options_json === 'string') {
          try {
            const p = JSON.parse(r.options_json);
            if (Array.isArray(p)) opts = p.map((x) => String(x));
          } catch {
            opts = [];
          }
        }
        if (opts.length >= 2) {
          // Chuẩn hóa đáp án đúng khớp chữ cái (A/B/C/D) hoặc nội dung
          const rawAns = String(r.correct_answer || '').trim();
          let matchedCorrect = rawAns;
          if (/^[A-D]$/i.test(rawAns)) {
            const idx = rawAns.toUpperCase().charCodeAt(0) - 65;
            if (opts[idx]) matchedCorrect = opts[idx];
          } else {
            const exact = opts.find(
              (o) => normalizeTextForCompare(o) === normalizeTextForCompare(rawAns)
            );
            if (exact) matchedCorrect = exact;
          }
          parsed.push({
            id: Number(r.id),
            content: String(r.content || ''),
            options: opts.slice(0, 4),
            correctAnswer: matchedCorrect,
            explanation: r.explanation ? String(r.explanation) : null,
            skillTag: r.skill_tag ? String(r.skill_tag) : null,
            media: mediaMap.get(Number(r.id)) || [],
          });
        }
      }

      if (parsed.length < 5) {
        for (const fb of FALLBACK_QUIZ_QUESTIONS) {
          if (parsed.length >= 5) break;
          parsed.push(fb);
        }
      }
      return parsed.slice(0, 5);
    } catch {
      return FALLBACK_QUIZ_QUESTIONS;
    }
  }

  private async loadFlashcardDeck(
    deckId?: string | number,
    hostUserId?: number
  ): Promise<{ title: string; cards: Array<{ front: string; back: string }> } | null> {
    if (typeof deckId === 'string' && deckId.startsWith('builtin_')) {
      const found = BUILTIN_FLASHCARD_DECKS.find((d) => d.id === deckId);
      if (found) return { title: found.title, cards: found.cards };
    }
    const numericId = Number(deckId);
    if (Number.isInteger(numericId) && numericId > 0) {
      const [rows] = await pool.query<RowDataPacket[]>(
        `SELECT title, cards_json, student_id FROM flashcard_decks WHERE id = ? LIMIT 1`,
        [numericId]
      );
      if (rows.length > 0 && (!hostUserId || Number(rows[0].student_id) === hostUserId)) {
        let cards: Array<{ front: string; back: string }> = [];
        const raw = rows[0].cards_json;
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (Array.isArray(parsed)) {
          cards = parsed
            .filter((c) => c && (c.front || c.question) && (c.back || c.answer))
            .map((c) => ({
              front: String(c.front || c.question),
              back: String(c.back || c.answer),
            }));
        }
        if (cards.length >= 2) {
          return { title: String(rows[0].title || 'Bộ thẻ AI Studio'), cards };
        }
      }
    }
    return BUILTIN_FLASHCARD_DECKS[0];
  }

  private startQuizRound(rt: InternalRoomGameRuntime, idx: number): void {
    this.clearTimers(rt);
    if (!rt.quizQuestions || idx >= rt.quizQuestions.length) {
      void this.finishGame(rt, true);
      return;
    }
    const q = rt.quizQuestions[idx];
    rt.quizAnsweredThisRound = new Set();
    rt.publicState.status = 'PLAYING';
    rt.publicState.roundIndex = idx;
    rt.publicState.phaseEndsAt = Date.now() + 20_000;
    rt.publicState.quiz = {
      questionContent: q.content,
      options: q.options,
      skillTag: q.skillTag,
      media: q.media || [],
      answeredMemberIds: [],
    };
    this.broadcastState(rt);

    const t = setTimeout(() => {
      this.revealQuizRound(rt);
    }, 20_000);
    rt.timers.push(t);
  }

  private revealQuizRound(rt: InternalRoomGameRuntime): void {
    this.clearTimers(rt);
    if (!rt.quizQuestions || rt.publicState.status === 'ENDED') return;
    const q = rt.quizQuestions[rt.publicState.roundIndex];
    if (!q) return;

    rt.publicState.status = 'INTERMISSION';
    rt.publicState.phaseEndsAt = Date.now() + 3000;
    rt.publicState.quiz = {
      questionContent: q.content,
      options: q.options,
      skillTag: q.skillTag,
      media: q.media || [],
      answeredMemberIds: Array.from(rt.quizAnsweredThisRound || []),
      correctAnswer: q.correctAnswer,
      explanation: q.explanation,
    };
    this.broadcastState(rt);

    const t = setTimeout(() => {
      void this.advanceQuizOrEnd(rt);
    }, 3000);
    rt.timers.push(t);
  }

  private async advanceQuizOrEnd(rt: InternalRoomGameRuntime): Promise<void> {
    if (!rt.quizQuestions) return;
    const nextIdx = rt.publicState.roundIndex + 1;
    if (nextIdx >= rt.quizQuestions.length) {
      await this.finishGame(rt, true);
    } else {
      this.startQuizRound(rt, nextIdx);
    }
  }

  private startTermHintRound(rt: InternalRoomGameRuntime, idx: number): void {
    this.clearTimers(rt);
    if (!rt.termItems || idx >= rt.termItems.length) {
      void this.finishGame(rt, true);
      return;
    }
    const item = rt.termItems[idx];
    rt.publicState.status = 'PLAYING';
    rt.publicState.roundIndex = idx;
    rt.publicState.phaseEndsAt = Date.now() + 30_000;
    rt.publicState.termGuess = {
      subMode: 'HINTS',
      subject: item.subject,
      hintsRevealed: [item.hints[0]],
      hintLevel: 1,
      solvedByMemberId: null,
      solvedByName: null,
      recentGuesses: [],
    };
    this.broadcastState(rt);

    // Mở gợi ý 2 sau 10s, gợi ý 3 sau 20s, chốt vòng sau 30s
    const t1 = setTimeout(() => {
      if (rt.publicState.status !== 'PLAYING' || !rt.publicState.termGuess) return;
      rt.publicState.termGuess.hintsRevealed = [item.hints[0], item.hints[1]];
      rt.publicState.termGuess.hintLevel = 2;
      this.onBroadcast(rt.roomCode, 'game:tick', { hintLevel: 2 });
      this.broadcastState(rt);
    }, 10_000);

    const t2 = setTimeout(() => {
      if (rt.publicState.status !== 'PLAYING' || !rt.publicState.termGuess) return;
      rt.publicState.termGuess.hintsRevealed = [item.hints[0], item.hints[1], item.hints[2]];
      rt.publicState.termGuess.hintLevel = 3;
      this.onBroadcast(rt.roomCode, 'game:tick', { hintLevel: 3 });
      this.broadcastState(rt);
    }, 20_000);

    const t3 = setTimeout(() => {
      this.revealTermHintRound(rt);
    }, 30_000);

    rt.timers.push(t1, t2, t3);
  }

  private revealTermHintRound(rt: InternalRoomGameRuntime): void {
    this.clearTimers(rt);
    if (!rt.termItems || !rt.publicState.termGuess || rt.publicState.status === 'ENDED') return;
    const item = rt.termItems[rt.publicState.roundIndex];
    if (!item) return;

    rt.publicState.status = 'INTERMISSION';
    rt.publicState.phaseEndsAt = Date.now() + 3000;
    rt.publicState.termGuess.hintsRevealed = [...item.hints];
    rt.publicState.termGuess.revealedTerm = item.term;
    this.broadcastState(rt);

    const t = setTimeout(() => {
      void this.advanceTermHintOrEnd(rt);
    }, 3000);
    rt.timers.push(t);
  }

  private async advanceTermHintOrEnd(rt: InternalRoomGameRuntime): Promise<void> {
    if (!rt.termItems) return;
    const nextIdx = rt.publicState.roundIndex + 1;
    if (nextIdx >= rt.termItems.length) {
      await this.finishGame(rt, true);
    } else {
      this.startTermHintRound(rt, nextIdx);
    }
  }

  private scheduleWordChainTimeout(rt: InternalRoomGameRuntime): void {
    this.clearTimers(rt);
    const t = setTimeout(() => {
      if (rt.publicState.termGuess) {
        rt.publicState.termGuess.lastMoveNote = `Hết 12 giây! Kết thúc chuỗi ở ${rt.publicState.termGuess.chainLength || 0} từ.`;
      }
      void this.finishGame(rt, true);
    }, 12_500);
    rt.timers.push(t);
  }

  private startFlashcardRound(rt: InternalRoomGameRuntime, idx: number): void {
    this.clearTimers(rt);
    if (!rt.flashcardItems || idx >= rt.flashcardItems.length) {
      void this.finishGame(rt, true);
      return;
    }
    const card = rt.flashcardItems[idx];
    rt.flashcardAnsweredThisRound = new Set();
    rt.publicState.status = 'PLAYING';
    rt.publicState.roundIndex = idx;
    rt.publicState.phaseEndsAt = Date.now() + 15_000;
    rt.publicState.flashcard = {
      deckTitle: rt.publicState.flashcard?.deckTitle || 'Flashcard',
      front: card.front,
      options: card.options,
      answeredMemberIds: [],
    };
    this.broadcastState(rt);

    const t = setTimeout(() => {
      this.revealFlashcardRound(rt);
    }, 15_000);
    rt.timers.push(t);
  }

  private revealFlashcardRound(rt: InternalRoomGameRuntime): void {
    this.clearTimers(rt);
    if (!rt.flashcardItems || !rt.publicState.flashcard || rt.publicState.status === 'ENDED') return;
    const card = rt.flashcardItems[rt.publicState.roundIndex];
    if (!card) return;

    rt.publicState.status = 'INTERMISSION';
    rt.publicState.phaseEndsAt = Date.now() + 3000;
    rt.publicState.flashcard.correctBack = card.correctBack;
    rt.publicState.flashcard.answeredMemberIds = Array.from(rt.flashcardAnsweredThisRound || []);
    this.broadcastState(rt);

    const t = setTimeout(() => {
      void this.advanceFlashcardOrEnd(rt);
    }, 3000);
    rt.timers.push(t);
  }

  private async advanceFlashcardOrEnd(rt: InternalRoomGameRuntime): Promise<void> {
    if (!rt.flashcardItems) return;
    const nextIdx = rt.publicState.roundIndex + 1;
    if (nextIdx >= rt.flashcardItems.length) {
      await this.finishGame(rt, true);
    } else {
      this.startFlashcardRound(rt, nextIdx);
    }
  }

  private async finalizeReverseProof(rt: InternalRoomGameRuntime): Promise<void> {
    this.clearTimers(rt);
    const rp = rt.publicState.reverseProof;
    if (!rp || rt.publicState.status === 'ENDED') return;

    const peerTotal = Math.max(1, rp.peerTotal);
    const passed = rp.understoodMemberIds.length * 2 >= peerTotal && rp.understoodMemberIds.length > 0;
    rp.passed = passed;
    rp.subPhase = 'RESULT';

    rt.publicState.status = 'ENDED';
    rt.publicState.phaseEndsAt = null;

    const xpRewards: Array<{ memberId: number; displayName: string; xpAdded: number; capped: boolean }> = [];
    if (passed) {
      for (const s of rt.publicState.scores) {
        const uid = rt.memberToUser.get(s.memberId);
        if (!uid) continue;
        const targetXp = s.memberId === rp.speakerMemberId ? 30 : 15;
        const awarded = await awardRoomGameXpWithDailyCap(uid, targetXp);
        s.xpAwarded = awarded.xp_added;
        xpRewards.push({
          memberId: s.memberId,
          displayName: s.displayName,
          xpAdded: awarded.xp_added,
          capped: !awarded.awarded && awarded.count_today >= awarded.max_per_day,
        });
      }
    }

    rt.publicState.xpRewards = xpRewards;
    this.broadcastState(rt);
    this.onBroadcast(rt.roomCode, 'game:ended', rt.publicState);
  }

  private async finishGame(rt: InternalRoomGameRuntime, grantXp: boolean): Promise<void> {
    this.clearTimers(rt);
    if (rt.publicState.status === 'ENDED') return;

    rt.publicState.status = 'ENDED';
    rt.publicState.phaseEndsAt = null;
    rt.publicState.scores.sort((a, b) => b.score - a.score || b.correctCount - a.correctCount);

    const xpRewards: Array<{ memberId: number; displayName: string; xpAdded: number; capped: boolean }> = [];

    if (grantXp) {
      const topScore = rt.publicState.scores[0]?.score ?? 0;
      for (let i = 0; i < rt.publicState.scores.length; i += 1) {
        const entry = rt.publicState.scores[i];
        const uid = rt.memberToUser.get(entry.memberId);
        if (!uid) continue;

        let xpAmount = 0;
        if (rt.publicState.type === 'QUIZ_SPRINT') {
          xpAmount = i === 0 && topScore > 0 ? 40 : 25;
        } else if (rt.publicState.type === 'TERM_GUESS') {
          if (rt.publicState.termGuess?.subMode === 'WORD_CHAIN') {
            const chain = rt.publicState.termGuess.chainLength || 0;
            xpAmount = chain > 0 ? Math.min(35, 10 + chain * 3) : 10;
          } else {
            xpAmount = i === 0 && topScore > 0 ? 35 : 25;
          }
        } else if (rt.publicState.type === 'FLASHCARD_RACE') {
          xpAmount = i === 0 && topScore > 0 ? 35 : 25;
        }

        if (xpAmount > 0) {
          const res = await awardRoomGameXpWithDailyCap(uid, xpAmount);
          entry.xpAwarded = res.xp_added;
          xpRewards.push({
            memberId: entry.memberId,
            displayName: entry.displayName,
            xpAdded: res.xp_added,
            capped: !res.awarded && res.count_today >= res.max_per_day,
          });
        }
      }
    }

    rt.publicState.xpRewards = xpRewards;
    this.broadcastState(rt);
    this.onBroadcast(rt.roomCode, 'game:ended', rt.publicState);
  }
}
