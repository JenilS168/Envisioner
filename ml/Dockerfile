FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOST=0.0.0.0 \
    PORT=7860 \
    ENVISIONER_ALLOWED_ORIGINS="*"

WORKDIR /app

COPY requirements-cpu.txt ./requirements-cpu.txt
RUN pip install --no-cache-dir -r requirements-cpu.txt

COPY . .
RUN chmod -R a+rX /app

EXPOSE 7860

CMD ["python", "server.py", "--device", "cpu", "--host", "0.0.0.0"]
