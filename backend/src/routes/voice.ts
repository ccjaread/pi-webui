import type { FastifyInstance } from "fastify";
import multipart from "@fastify/multipart";
import { transcribe } from "../lib/asr-client.js";

export async function voiceRoutes(fastify: FastifyInstance) {
  await fastify.register(multipart, { limits: { fileSize: 50 * 1024 * 1024, fields: 5, fieldSize: 1024 * 1024, parts: 10 } });

  fastify.post("/api/voice/transcribe", async (request, reply) => {
    const data = await request.file();
    if (!data) {
      return reply.status(400).send({ error: "No audio file provided" });
    }

    try {
      const buffer = await data.toBuffer();
      const text = await transcribe(buffer, data.mimetype);
      return { text };
    } catch (err: unknown) {
      request.log.error({ err }, "ASR transcription error");
      return reply.status(500).send({ error: "Transcription failed" });
    }
  });
}
