export const isTwitterUrl = (input: string): boolean => {
  return /^(https?:\/\/)?(www\.)?(x|twitter)\.com\/[\w]+/i.test(input);
};

export const extractDisplayHandle = (input: string): string => {
  const match = input.match(/(?:https?:\/\/)?(?:www\.)?(?:x|twitter)\.com\/(@?[\w]+)/i);
  if (match) return '@' + match[1].replace(/^@/, '');

  return input;
};
