# Dünya proje haritası

## Çalıştırma
Yalnızca Python 3 gerekir; paket kurulumu ve internet gerekmez.

    python server.py        # macOS/Linux'ta: python3 server.py

- Ofis ekranı (kendiliğinden akar): http://localhost:3000/
- Etkileşimli dashboard: http://localhost:3000/dashboard

## Veri
Excel dosyalarını `docs/` klasörüne koyun (git'e gönderilmez). Sayfayı yenilemeye gerek yok;
değişiklik birkaç saniye içinde ekrana gelir.

`EST_ALL_EUR...xlsx` ve `EST_ALL_USD...xlsx` okunur. İlk sayfanın ilk dört sütunu sırasıyla:
proje kodu, proje adı, durum, ülke.

- Her gruptan en son değiştirilen dosya okunur.
- Yalnızca adı olan projeler gösterilir; aynı kod bir kez sayılır. Para sütunları okunmaz.
- Durum `Completed` ya da `Ongoing` olmalı. Ülke adı Türkçe ya da İngilizce yazılabilir.
- Dosya ya da satır yoksa küre boş döner.
