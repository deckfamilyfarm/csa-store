import { farmStaging } from "./farmStagingMode.js";

const BREVO_FORM_HOST = "https://26403a96.sibforms.com";
const BREVO_FORM_PATH = "/serve/MUIFAO6un1rBGN4adXErvqOWXCxkIWYPp1GIkQZGOieBeVsNZJpLVfHfCQO-DJIv0x77pReGzdXSConcwkFsGL9CBYUwql0kaEMYtGUWzqLNsC8iqevT2lzdKON8f-8gxdSeufM1N3QVHNRhrITCTeHyqby2gwDa8oRhao_1YDx_MzmRDnqfCKRhxdeWZDxwXyRoHb6G1wGAIR_d";

function publicFormUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : "";
  } catch {
    return "";
  }
}

const configuredEmbedUrl = import.meta.env.VITE_BREVO_SIGNUP_EMBED_URL;
const configuredHostedUrl = import.meta.env.VITE_BREVO_SIGNUP_FORM_URL;
const usePublishedForm = configuredEmbedUrl === undefined && configuredHostedUrl === undefined;
export const embedUrl = farmStaging ? "" : publicFormUrl(usePublishedForm ? `${BREVO_FORM_HOST}/v2${BREVO_FORM_PATH}` : configuredEmbedUrl);
export const hostedUrl = farmStaging ? "" : publicFormUrl(usePublishedForm ? `${BREVO_FORM_HOST}${BREVO_FORM_PATH}` : configuredHostedUrl);
