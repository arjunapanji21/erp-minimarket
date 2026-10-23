import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const port = Number(process.env.PORT ?? 8787);
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`@starter/api listening on :${port}`);
}

void bootstrap();
