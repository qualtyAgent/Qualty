import { API_BASE_URL } from "../../../constants/api";

/** Backend URL that generates the PNG report card for a given token address. */
export const getReportImageUrl = (address: string): string => `${API_BASE_URL}/verifications/${address}/report-image`;
