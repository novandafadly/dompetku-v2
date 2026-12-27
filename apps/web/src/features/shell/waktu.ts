export type Waktu = 'pagi' | 'siang' | 'sore' | 'malam';

/** Batas jam setempat HP: pagi 04, siang 11, sore 15, malam 18 (sampai 03.59). */
export const WAKTU_BATAS = [4, 11, 15, 18] as const;

/** Waktu gambar dari jam setempat (0-23): pagi 04-10, siang 11-14, sore 15-17, selain itu malam. */
export function waktuDariJam(jam: number): Waktu {
  if (jam >= 4 && jam < 11) return 'pagi';
  if (jam >= 11 && jam < 15) return 'siang';
  if (jam >= 15 && jam < 18) return 'sore';
  return 'malam';
}

/**
 * Dijalankan inline di <head> sebelum cat pertama (sama seperti `themeBootScript`, nonce CSP dari
 * layout). Jam dibaca dari HP, bukan server: server memakai WIB, HP bisa WITA atau WIT.
 * Menulis `html[data-waktu]`, lalu menulis ulang saat tab kembali terlihat (`visibilitychange`),
 * saat halaman dipulihkan dari cache (`pageshow`), dan lewat satu timer ke batas jam berikutnya.
 * `useRefreshOnReturn` hanya menyegarkan data, tidak mengubah atribut `<html>`.
 */
export const waktuBootScript = `(function(){var d=document.documentElement,B=[4,11,15,18],h=null;function w(j){return j>=4&&j<11?'pagi':j>=11&&j<15?'siang':j>=15&&j<18?'sore':'malam'}function s(){var n=new Date();d.dataset.waktu=w(n.getHours());if(h!==null)clearTimeout(h);var t=null;for(var i=0;i<B.length;i++){var x=new Date(n.getTime());x.setHours(B[i],0,0,0);if(x.getTime()>n.getTime()){t=x;break}}if(t===null){t=new Date(n.getTime());t.setDate(t.getDate()+1);t.setHours(B[0],0,0,0)}h=setTimeout(s,Math.max(1000,t.getTime()-n.getTime()))}s();document.addEventListener('visibilitychange',function(){if(!document.hidden)s()});addEventListener('pageshow',s)})();`;
