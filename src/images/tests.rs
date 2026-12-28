use super::{measure, type_of};

#[test]
fn measures_every_format() {
    let png = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR\0\0\x03\xc0\0\0\x02\x58";
    let gif = b"GIF89a\xc0\x03\x58\x02";
    let jpeg = b"\xff\xd8\xff\xe0\0\x04ab\xff\xc2\0\x11\x08\x02\x58\x03\xc0";
    let lossy = b"RIFF\0\0\0\0WEBPVP8 \0\0\0\0\0\0\0\x9d\x01\x2a\xc0\x03\x58\x02";
    let wide = b"RIFF\0\0\0\0WEBPVP8X\0\0\0\0\0\0\0\0\xbf\x03\0\x57\x02\0";
    let bits = (959u32 | 599 << 14).to_le_bytes();
    let lossless = [b"RIFF\0\0\0\0WEBPVP8L\0\0\0\0\x2f".as_slice(), &bits].concat();
    for (ending, bytes) in
        [("png", &png[..]), ("gif", gif), ("jpg", jpeg), ("webp", lossy), ("webp", wide), ("webp", &lossless)]
    {
        assert_eq!(measure(bytes), Some((ending, 960, 600)), "{ending}");
        (0..bytes.len()).for_each(|end| assert_eq!(measure(&bytes[..end]), None, "{ending} {end}"));
    }
    assert_eq!(measure(b"<svg xmlns='http://www.w3.org/2000/svg'/>"), None);
    assert_eq!(measure(b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR\0\x01\0\0\0\x01\0\0"), None);
}

#[test]
fn stays_in_its_folder() {
    assert_eq!(type_of(&format!("{}.png", "a".repeat(32))), Some("image/png"));
    for id in ["../people.json", "a.png", &format!("{}.svg", "a".repeat(32)), &format!("{}.png/..", "a".repeat(32))] {
        assert_eq!(type_of(id), None, "{id}");
    }
}
