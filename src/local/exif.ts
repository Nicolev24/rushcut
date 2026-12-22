// Date de prise de vue d'une photo JPEG (EXIF). La date du fichier change quand on copie la photo :
// elle ne permet pas de la placer au bon moment du film. Fonction pure, testée dans tests/photos.test.ts.

const ASCII = 2;
const LONG = 4;

function lireBalises(v: DataView, tiff: number, ifd: number, petit: boolean): Map<number, string | number> {
	const out = new Map<number, string | number>();
	const n = v.getUint16(tiff + ifd, petit);
	for (let i = 0; i < n; i++) {
		const o = tiff + ifd + 2 + i * 12;
		const type = v.getUint16(o + 2, petit);
		const nb = v.getUint32(o + 4, petit);
		if (type === ASCII && nb < 200) {
			const debut = nb <= 4 ? o + 8 : tiff + v.getUint32(o + 8, petit);
			let s = '';
			for (let k = 0; k < nb - 1; k++) s += String.fromCharCode(v.getUint8(debut + k));
			out.set(v.getUint16(o, petit), s);
		} else if (type === LONG) out.set(v.getUint16(o, petit), v.getUint32(o + 8, petit));
	}
	return out;
}

/** Date de prise (ISO), ou null si la photo n'en contient pas. */
export function datePhoto(octets: ArrayBuffer): string | null {
	try {
		const v = new DataView(octets);
		if (v.getUint16(0) !== 0xffd8) return null;
		let p = 2;
		while (p + 4 < v.byteLength) {
			const marque = v.getUint16(p);
			if ((marque & 0xff00) !== 0xff00 || marque === 0xffda) return null;
			if (marque === 0xffe1 && v.getUint32(p + 4) === 0x45786966) {
				const tiff = p + 10;
				const petit = v.getUint16(tiff) === 0x4949;
				const exif = lireBalises(v, tiff, v.getUint32(tiff + 4, petit), petit).get(0x8769);
				if (typeof exif !== 'number') return null;
				const b = lireBalises(v, tiff, exif, petit);
				const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(String(b.get(0x9003) ?? ''));
				if (!m) return null;
				const decalage = String(b.get(0x9011) ?? '').trim();
				const d = new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}${/^[+-]\d\d:\d\d$/.test(decalage) ? decalage : ''}`);
				return Number.isNaN(d.getTime()) ? null : d.toISOString();
			}
			p += 2 + v.getUint16(p + 2);
		}
	} catch {
		/* fichier coupé ou inhabituel */
	}
	return null;
}
