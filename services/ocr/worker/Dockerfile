FROM python:3.12-slim-bookworm

# OCRmyPDF includes the Tesseract and PDF tools needed by the worker.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ocrmypdf tesseract-ocr-eng tesseract-ocr-spa unpaper poppler-utils \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY worker/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY worker/ /app/worker/
# Allow the application user to read the Python files.
RUN chmod -R a+rX /app/worker
RUN useradd --create-home --uid 10001 ocr && mkdir -p /data/jobs && chown ocr:ocr /data/jobs
USER ocr
