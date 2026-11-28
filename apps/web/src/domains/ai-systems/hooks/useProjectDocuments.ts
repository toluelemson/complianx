import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { trackMarketingEvent } from '@/platform/analytics/marketing';
import type {
  BillingPlan,
  BillingUsage,
  DocumentItem,
  GenerationReadiness,
} from '@complianx/contracts/ai-systems';
import {
  DEFAULT_DOCUMENT_SELECTION,
  DOCUMENT_GENERATION_OPTIONS,
} from '../constants/documents';
import {
  downloadDocument,
  downloadProjectDocuments,
  generateProjectDocuments,
  regenerateProjectDocument,
  getBillingPlan,
  getBillingUsage,
  listDocumentGenerationRuns,
  manageDocumentGenerationRun,
} from '../api';
import { selectDocumentTypesForCredits } from '../lib/project-page-logic';

export function useProjectDocuments(
  projectId: string,
  token: string | undefined,
  isOwner: boolean,
  monetizationEnabled: boolean,
  activeCompanyId: string | undefined,
  readiness?: GenerationReadiness,
  onDocumentsChanged?: () => void,
) {
  const [selectedDocumentTypes, setSelectedDocumentTypes] = useState<string[]>(
    () => [...DEFAULT_DOCUMENT_SELECTION],
  );
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<DocumentItem | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const previewRequestRef = useRef(0);
  const previewUrlRef = useRef<string | null>(null);
  const queryClient = useQueryClient();
  const completedRuns = useRef(new Map<string, number>());
  const runsKey = ['document-generation-runs', projectId, activeCompanyId];
  const runsQuery = useQuery({
    queryKey: runsKey,
    enabled: Boolean(projectId && token && activeCompanyId && isOwner),
    queryFn: () => listDocumentGenerationRuns(projectId),
    refetchInterval: (query) =>
      query.state.data?.some(
        ({ state }) => state === 'QUEUED' || state === 'RUNNING',
      )
        ? 2_000
        : false,
  });
  const generationAction = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'retry' | 'cancel' }) =>
      manageDocumentGenerationRun(projectId, id, action),
    onSettled: () => queryClient.invalidateQueries({ queryKey: runsKey }),
    onError: () =>
      toast.error(
        'Unable to update generation. Check its current status and try again.',
      ),
  });
  useEffect(() => {
    const runs = runsQuery.data ?? [];
    if (
      runs.some(
        ({ id, completedDocuments }) =>
          completedDocuments > (completedRuns.current.get(id) ?? 0),
      )
    ) {
      onDocumentsChanged?.();
      void queryClient.invalidateQueries({ queryKey: ['billing', 'usage'] });
    }
    completedRuns.current = new Map(
      runs.map(({ id, completedDocuments }) => [id, completedDocuments]),
    );
  }, [runsQuery.data, onDocumentsChanged, queryClient]);
  const planQuery = useQuery<BillingPlan>({
    queryKey: ['billing', 'plan'],
    queryFn: getBillingPlan,
  });
  const usageQuery = useQuery<BillingUsage>({
    queryKey: ['billing', 'usage'],
    queryFn: getBillingUsage,
  });
  const docLimit = !monetizationEnabled
    ? Number.MAX_SAFE_INTEGER
    : (planQuery.data?.limits?.docs ?? Number.MAX_SAFE_INTEGER);
  const docsUsed = usageQuery.data?.docsGenerated ?? 0;
  const docsRemaining =
    docLimit === Number.MAX_SAFE_INTEGER
      ? Number.MAX_SAFE_INTEGER
      : Math.max(0, docLimit - docsUsed);
  const isPaidPlan =
    !monetizationEnabled || (planQuery.data?.plan ?? 'FREE') !== 'FREE';
  const generateMutation = useMutation({
    mutationFn: (
      request:
        | { documentTypes: string[] }
        | { documentId: string; sectionId?: string },
    ) =>
      'documentId' in request
        ? request.sectionId
          ? regenerateProjectDocument(
              projectId,
              request.documentId,
              request.sectionId,
            )
          : regenerateProjectDocument(projectId, request.documentId)
        : generateProjectDocuments(projectId, request),
    onSuccess: () => {
      trackMarketingEvent('package_generated');
      toast.success('Compliance documents are being prepared');
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: runsKey }),
    onError: () => toast.error('Failed to trigger document generation'),
  });

  useEffect(() => {
    if (
      !monetizationEnabled ||
      !planQuery.data ||
      !usageQuery.data ||
      docLimit === Number.MAX_SAFE_INTEGER ||
      docsRemaining <= 0
    )
      return;
    if (selectedDocumentTypes.length > docsRemaining) {
      const nextSelection = selectDocumentTypesForCredits(
        DOCUMENT_GENERATION_OPTIONS,
        docsRemaining,
      );
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setSelectedDocumentTypes(nextSelection);
      toast(
        `You can generate up to ${docsRemaining} document${docsRemaining === 1 ? '' : 's'} with your current plan this month.`,
      );
    }
  }, [
    docLimit,
    docsRemaining,
    monetizationEnabled,
    planQuery.data,
    selectedDocumentTypes.length,
    usageQuery.data,
  ]);

  const hasMissingRequiredInformation = (types: string[]) =>
    readiness?.documents?.length
      ? readiness.documents.some(
          ({ documentType, status }) =>
            types.includes(documentType) && status === 'insufficient',
        )
      : readiness?.status === 'insufficient';
  const handleGenerateClick = () => {
    if (!isOwner)
      return void toast.error(
        'Only the project owner can generate documentation',
      );
    if (!selectedDocumentTypes.length)
      return void toast.error(
        'Select at least one framework before generating',
      );
    if (hasMissingRequiredInformation(selectedDocumentTypes))
      return void toast.error(
        'Add the missing project information before generating documentation.',
      );
    if (
      monetizationEnabled &&
      docLimit !== Number.MAX_SAFE_INTEGER &&
      docsRemaining <= 0
    ) {
      window.dispatchEvent(new Event('paywall'));
      return void toast.error(
        'You have reached your document limit. Upgrade to generate more.',
      );
    }
    if (
      monetizationEnabled &&
      docLimit !== Number.MAX_SAFE_INTEGER &&
      selectedDocumentTypes.length > docsRemaining
    ) {
      window.dispatchEvent(new Event('paywall'));
      return void toast.error(
        `You can generate ${docsRemaining || 0} more document${docsRemaining === 1 ? '' : 's'} this month. Upgrade for more.`,
      );
    }
    generateMutation.mutate({ documentTypes: selectedDocumentTypes });
  };
  const handleRegenerate = (
    documentId: string,
    type: string,
    sectionId?: string,
  ) => {
    if (!isOwner || generateMutation.isPending) return;
    if (hasMissingRequiredInformation([type])) {
      toast.error(
        'Complete the missing project information before generating a new version.',
      );
      return;
    }
    if (monetizationEnabled && docsRemaining <= 0) {
      window.dispatchEvent(new Event('paywall'));
      toast.error('You have reached your document limit.');
      return;
    }
    generateMutation.mutate({ documentId, sectionId });
  };
  const fetchBlob = async (docId: string) => {
    if (!token) throw new Error('Not authenticated');
    return downloadDocument(docId);
  };
  const handleDownload = async ({
    id: docId,
    type,
    version = 1,
  }: DocumentItem) => {
    try {
      setDownloadingId(docId);
      const url = URL.createObjectURL(await fetchBlob(docId));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${type}-v${version}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success('Download started');
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : 'Unable to download document',
      );
    } finally {
      setDownloadingId(null);
    }
  };
  const handlePreview = async (doc: DocumentItem) => {
    const requestId = ++previewRequestRef.current;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewDoc(doc);
    setPreviewUrl(null);
    setPreviewLoading(true);
    try {
      const url = URL.createObjectURL(await fetchBlob(doc.id));
      if (requestId !== previewRequestRef.current)
        return void URL.revokeObjectURL(url);
      previewUrlRef.current = url;
      setPreviewUrl(url);
    } catch (error) {
      if (requestId === previewRequestRef.current) {
        toast.error(
          error instanceof Error ? error.message : 'Unable to load preview',
        );
        setPreviewDoc(null);
      }
    } finally {
      if (requestId === previewRequestRef.current) setPreviewLoading(false);
    }
  };
  const handleZipDownload = async () => {
    if (!token) return void toast.error('Not authenticated');
    try {
      const url = URL.createObjectURL(
        await downloadProjectDocuments(projectId),
      );
      const link = document.createElement('a');
      link.href = url;
      link.download = `project-${projectId}-documents.zip`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success('ZIP download started');
    } catch {
      toast.error('Unable to download ZIP');
    }
  };
  const closePreview = () => {
    previewRequestRef.current += 1;
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPreviewDoc(null);
    setPreviewUrl(null);
    setPreviewLoading(false);
  };
  useEffect(
    () => () => {
      previewRequestRef.current += 1;
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    },
    [],
  );

  const selectionIsDefault =
    DEFAULT_DOCUMENT_SELECTION.every((type) =>
      selectedDocumentTypes.includes(type),
    ) && selectedDocumentTypes.length === DEFAULT_DOCUMENT_SELECTION.length;
  return {
    runsQuery,
    generationAction,
    planQuery,
    usageQuery,
    selectedDocumentTypes,
    selectionIsDefault,
    toggleDocumentType: (type: string) =>
      setSelectedDocumentTypes((prev) =>
        prev.includes(type)
          ? prev.filter((item) => item !== type)
          : DOCUMENT_GENERATION_OPTIONS.map((option) => option.type).filter(
              (item) => new Set([...prev, type]).has(item),
            ),
      ),
    resetDocumentSelections: () =>
      setSelectedDocumentTypes([...DEFAULT_DOCUMENT_SELECTION]),
    docLimit,
    docsUsed,
    docsRemaining,
    isPaidPlan,
    generateMutation,
    handleGenerateClick,
    handleRegenerate,
    downloadingId,
    previewDoc,
    previewUrl,
    previewLoading,
    handleDownload,
    handlePreview,
    handleZipDownload,
    closePreview,
  };
}
