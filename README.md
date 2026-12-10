# Dünya proje haritası

## Çalıştırma
    npm install     # yalnızca ilk kurulumda
    npm start

- Ofis ekranı (kendiliğinden akar): http://localhost:3000/
- Etkileşimli dashboard: http://localhost:3000/dashboard

## Veri
Excel dosyalarını `docs/` klasörüne koyun (git'e gönderilmez). Sayfayı yenilemeye gerek yok;
değişiklik birkaç saniye içinde ekrana gelir.

| Dosya adı başlangıcı | Sütun sırası |
|---|---|
| `EST_ALL_EUR`, `EST_ALL_USD` | proje kodu, proje adı, durum, ülke |
| `projeler eur ulkeler`, `projeler usd ulkeler` | proje kodu, durum, ülke |

- Her gruptan en son değiştirilen dosya okunur.
- Yalnızca adı olan projeler gösterilir. Para sütunları okunmaz.
- Durum `Completed` ya da `Ongoing` olmalı. Ülke adı Türkçe ya da İngilizce yazılabilir.
- Dosya ya da satır yoksa küre boş döner.
