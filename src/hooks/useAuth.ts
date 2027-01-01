import { useQueryClient } from "@tanstack/react-query";
import { onClientError } from "@/lib/error-report";
import { trpc } from "@/lib/trpc";
import { useCallback, useEffect, useMemo } from "react";
import { useNavigate } from "react-router";
import { LOGIN_PATH } from "@/const";

type UseAuthOptions = {
  redirectOnUnauthenticated?: boolean;
  redirectPath?: string;
};

export function useAuth(options?: UseAuthOptions) {
  const { redirectOnUnauthenticated = false, redirectPath = LOGIN_PATH } =
    options ?? {};

  const navigate = useNavigate();

  const queryClient = useQueryClient();

  const {
    data: user,
    isPending,
    isFetching,
    error,
    refetch,
  } = trpc.auth.me.useQuery(undefined, {
    staleTime: 1000 * 60 * 5,
    refetchOnWindowFocus: "always",
    refetchOnReconnect: "always",
    retry: 2,
    retryDelay: 750,
    networkMode: "always",
  });
  const isLoading = isPending || (isFetching && user === undefined);

  // 作品与钱包使用 REST。收到 401 后向身份接口核对，超时与 5xx 不应让用户退出。
  useEffect(() => {
    if (!user) return;
    return onClientError((report) => {
      if (report?.status === 401 && /^\/api\/(jobs|wallet)\b/.test(report.path)) {
        void refetch({ cancelRefetch: false });
      }
    });
  }, [user, refetch]);

  const logoutMutation = trpc.auth.logout.useMutation({
    onSuccess: async () => {
      await queryClient.cancelQueries();
      queryClient.clear();
      navigate(redirectPath);
    },
  });

  const logout = useCallback(() => logoutMutation.mutate(), [logoutMutation]);

  useEffect(() => {
    if (redirectOnUnauthenticated && !isLoading && user === null && !error) {
      const currentPath = window.location.pathname;
      if (currentPath !== redirectPath) {
        navigate(redirectPath);
      }
    }
  }, [redirectOnUnauthenticated, isLoading, user, error, navigate, redirectPath]);

  return useMemo(
    () => ({
      user: user ?? null,
      isAuthenticated: !!user,
      isLoading: isLoading || logoutMutation.isPending,
      error,
      logout,
      refresh: refetch,
    }),
    [user, isLoading, logoutMutation.isPending, error, logout, refetch],
  );
}
