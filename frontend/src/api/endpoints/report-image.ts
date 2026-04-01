import apiClient from "../client";

/** Fetches the server-generated PNG report card as a Blob. */
export const fetchReportImage = async (address: string): Promise<Blob> => {
  const { data } = await apiClient.get<Blob>(`/verifications/${encodeURIComponent(address)}/report-image`, {
    responseType: "blob",
  });

  return data;
};
