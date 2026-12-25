import {
  experimental_ProviderIcon as ProviderIcon,
  experimental_useProviders,
} from "@get-bb/plugin-sdk/app";

type ProviderLogoProps = { providerId: string | null; label?: string };
export function ProviderLogo({ providerId, label }: ProviderLogoProps) {
  const providers = experimental_useProviders().providers;
  const provider = providers.find((item) => item.id === providerId) ?? {
    id: providerId ?? "",
  };
  return (
    <ProviderIcon
      providerKind="agent"
      provider={provider}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      className="size-4 shrink-0"
    />
  );
}
