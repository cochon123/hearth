import { downloadText } from "./download";
import type { SendPlatform } from "@/core/bim/types";
import type { HouseModel } from "@/core/model/types";
import { remoteSendHouse } from "@/delivery/send";

export async function downloadSendHouse(model: HouseModel, platform: SendPlatform) {
  const result = await remoteSendHouse(model, platform);
  downloadText(result.filename, result.body, result.mime);
  return result;
}
