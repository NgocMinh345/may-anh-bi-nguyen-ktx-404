# Máy Ảnh Bị Nguyền — Ký Túc Xá 404

Game kinh dị góc nhìn thứ nhất phong cách Cursed Digicam (máy ảnh kỹ thuật số bị nguyền rủa / found footage / retro lo-fi).

## Chơi ngay

Chơi tại GitHub Pages: https://ngocminh345.github.io/may-anh-bi-nguyen-ktx-404/

Hoặc chạy local: mở file `index.html` bằng trình duyệt, hay chạy server tĩnh rồi mở http://localhost:8000:

```bash
python3 -m http.server 8000
```

## Cấu trúc project

```
may-anh-bi-nguyen-ktx-404/
├── index.html            # Trang chính: khung LCD, HUD, album, màn hình kết thúc
├── css/
│   └── style.css         # Toàn bộ giao diện (LCD, HUD, scanline, vignette...)
├── js/
│   ├── game.js           # Toàn bộ logic game (FPS, FLASH/IR, chụp dị thường, thực thể, pin...)
│   └── vendor/
│       └── three.min.js  # Three.js (đóng gói sẵn, không cần CDN)
└── README.md
```

## Bối cảnh

Năm 2004, ký túc xá 404 bị bỏ hoang. Bạn mang theo chiếc máy ảnh kỹ thuật số cũ để ghi lại những gì còn sót lại — và phát hiện ra những thứ mắt thường không thấy.

## Cách chơi

- **WASD** di chuyển, **chuột** xoay góc nhìn (trên điện thoại: cần điều khiển cảm ứng)
- **Space**: giơ máy ảnh lên
- **F**: chụp ảnh (tốn 4% pin, có tiếng màn trập + chớp flash + độ trễ xử lý như máy cũ)
- **R**: chuyển chế độ FLASH / IR (nhìn đêm)
- **Tab**: mở album ảnh đã chụp (Playback) — có ảnh tự biến đổi
- Chụp đủ **8 dị thường** (bóng ma chỉ thấy qua ống kính, chữ viết và dấu chân chỉ thấy ở IR), rồi thoát qua cửa **EXIT**
- Thực thể rình rập phản ứng với ánh sáng flash. Dùng flash quá nhiều hoặc để hết pin sẽ tăng mức nguy hiểm, nhiễu màn hình nặng dần rồi jumpscare.

## Công nghệ

- HTML5 + CSS3 + JavaScript thuần, Three.js (đóng gói sẵn trong `js/vendor/`), Web Audio API tạo âm thanh (màn trập, tim đập, rè điện, bước chân)
- Responsive, hỗ trợ chuột + bàn phím và cảm ứng
