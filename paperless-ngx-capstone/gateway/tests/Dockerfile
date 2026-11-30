FROM python:3.12-alpine

WORKDIR /workspace
COPY tests/requirements.txt /workspace/tests/requirements.txt
RUN pip install --no-cache-dir -r /workspace/tests/requirements.txt
COPY scripts /workspace/scripts
COPY kong /workspace/kong
COPY tests /workspace/tests

ENV PYTHONPATH=/workspace/scripts:/workspace/tests
WORKDIR /workspace/tests
ENTRYPOINT ["pytest", "-q", "test_gateway.py"]
