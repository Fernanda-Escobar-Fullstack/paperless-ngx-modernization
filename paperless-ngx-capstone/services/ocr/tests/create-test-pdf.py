#!/usr/bin/env python3
"""Create a small valid PDF for local smoke tests (standard library only)."""
import sys
from pathlib import Path

content = b"BT /F1 18 Tf 50 140 Td (Hello OCR test) Tj ET\n"
objects = [
    b"<< /Type /Catalog /Pages 2 0 R >>",
    b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] "
    b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    f"<< /Length {len(content)} >>\nstream\n".encode() + content + b"endstream",
]
data = bytearray(b"%PDF-1.4\n")
offsets = [0]
for index, obj in enumerate(objects, 1):
    offsets.append(len(data))
    data.extend(f"{index} 0 obj\n".encode() + obj + b"\nendobj\n")
xref = len(data)
data.extend(f"xref\n0 {len(objects)+1}\n0000000000 65535 f \n".encode())
for offset in offsets[1:]:
    data.extend(f"{offset:010d} 00000 n \n".encode())
data.extend(f"trailer\n<< /Size {len(objects)+1} /Root 1 0 R >>\n".encode())
data.extend(f"startxref\n{xref}\n%%EOF\n".encode())
Path(sys.argv[1]).write_bytes(data)
