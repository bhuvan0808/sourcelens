export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: { extensions?: Json; operationName?: string; query?: string; variables?: Json };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      app_config: {
        Row: {
          key: string;
          updated_at: string;
          value: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          key: string;
          updated_at?: string;
          value: NonNullable<Json>;
        };
        Update: {
          key?: string;
          updated_at?: string;
          value?: NonNullable<Json>;
        };
        Relationships: [];
      };
      budget_state: {
        Row: {
          free_requests_limit: number | null;
          free_requests_remaining: number | null;
          limit_remaining_usd: number | null;
          limit_usd: number | null;
          provider: string;
          refresh_lease_until: string | null;
          refreshed_at: string | null;
          updated_at: string;
          usage_usd: number | null;
        };
        ComputedFields: never;
        Insert: {
          free_requests_limit?: number | null;
          free_requests_remaining?: number | null;
          limit_remaining_usd?: number | null;
          limit_usd?: number | null;
          provider: string;
          refresh_lease_until?: string | null;
          refreshed_at?: string | null;
          updated_at?: string;
          usage_usd?: number | null;
        };
        Update: {
          free_requests_limit?: number | null;
          free_requests_remaining?: number | null;
          limit_remaining_usd?: number | null;
          limit_usd?: number | null;
          provider?: string;
          refresh_lease_until?: string | null;
          refreshed_at?: string | null;
          updated_at?: string;
          usage_usd?: number | null;
        };
        Relationships: [];
      };
      chunks: {
        Row: {
          content: string;
          context: string;
          document_id: string;
          embedding: unknown;
          fts: unknown;
          fts_simple: unknown;
          heading_path: string[];
          id: string;
          kind: string;
          layout: NonNullable<Json>;
          ordinal: number;
          owner_id: string;
          page_end: number;
          page_no: number;
          table_confidence: number | null;
          token_count: number;
          version_id: string;
        };
        ComputedFields: never;
        Insert: {
          content: string;
          context: string;
          document_id: string;
          embedding?: unknown;
          fts?: never;
          fts_simple?: never;
          heading_path?: string[];
          id?: string;
          kind: string;
          layout?: NonNullable<Json>;
          ordinal: number;
          owner_id: string;
          page_end: number;
          page_no: number;
          table_confidence?: number | null;
          token_count: number;
          version_id: string;
        };
        Update: {
          content?: string;
          context?: string;
          document_id?: string;
          embedding?: unknown;
          fts?: never;
          fts_simple?: never;
          heading_path?: string[];
          id?: string;
          kind?: string;
          layout?: NonNullable<Json>;
          ordinal?: number;
          owner_id?: string;
          page_end?: number;
          page_no?: number;
          table_confidence?: number | null;
          token_count?: number;
          version_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "chunks_version_id_document_id_owner_id_fkey";
            columns: ["version_id", "document_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "document_versions";
            referencedColumns: ["id", "document_id", "owner_id"];
          },
        ];
      };
      conversations: {
        Row: {
          created_at: string;
          document_ids: string[];
          id: string;
          owner_id: string;
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          document_ids?: string[];
          id?: string;
          owner_id: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          document_ids?: string[];
          id?: string;
          owner_id?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      deletion_receipts: {
        Row: {
          completed_at: string | null;
          counts: Json | null;
          id: string;
          kind: string;
          owner_id: string;
          requested_at: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          completed_at?: string | null;
          counts?: Json | null;
          id?: string;
          kind: string;
          owner_id: string;
          requested_at?: string;
          status?: string;
        };
        Update: {
          completed_at?: string | null;
          counts?: Json | null;
          id?: string;
          kind?: string;
          owner_id?: string;
          requested_at?: string;
          status?: string;
        };
        Relationships: [];
      };
      document_briefs: {
        Row: {
          content: Json | null;
          created_at: string;
          document_id: string;
          model: string | null;
          owner_id: string;
          provider: string | null;
          status: string;
          updated_at: string;
          version_id: string;
        };
        ComputedFields: never;
        Insert: {
          content?: Json | null;
          created_at?: string;
          document_id: string;
          model?: string | null;
          owner_id: string;
          provider?: string | null;
          status?: string;
          updated_at?: string;
          version_id: string;
        };
        Update: {
          content?: Json | null;
          created_at?: string;
          document_id?: string;
          model?: string | null;
          owner_id?: string;
          provider?: string | null;
          status?: string;
          updated_at?: string;
          version_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "document_briefs_version_id_document_id_owner_id_fkey";
            columns: ["version_id", "document_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "document_versions";
            referencedColumns: ["id", "document_id", "owner_id"];
          },
        ];
      };
      document_versions: {
        Row: {
          byte_size: number;
          coverage: Json | null;
          created_at: string;
          document_id: string;
          embedding_model: string | null;
          error_code: string | null;
          file_name: string;
          id: string;
          object_path: string;
          owner_id: string;
          page_count: number | null;
          parser_version: string | null;
          progress: Json | null;
          published_at: string | null;
          sha256: string | null;
          status: string;
          superseded_at: string | null;
          version_no: number;
        };
        ComputedFields: never;
        Insert: {
          byte_size: number;
          coverage?: Json | null;
          created_at?: string;
          document_id: string;
          embedding_model?: string | null;
          error_code?: string | null;
          file_name: string;
          id?: string;
          object_path: string;
          owner_id: string;
          page_count?: number | null;
          parser_version?: string | null;
          progress?: Json | null;
          published_at?: string | null;
          sha256?: string | null;
          status?: string;
          superseded_at?: string | null;
          version_no: number;
        };
        Update: {
          byte_size?: number;
          coverage?: Json | null;
          created_at?: string;
          document_id?: string;
          embedding_model?: string | null;
          error_code?: string | null;
          file_name?: string;
          id?: string;
          object_path?: string;
          owner_id?: string;
          page_count?: number | null;
          parser_version?: string | null;
          progress?: Json | null;
          published_at?: string | null;
          sha256?: string | null;
          status?: string;
          superseded_at?: string | null;
          version_no?: number;
        };
        Relationships: [
          {
            foreignKeyName: "document_versions_document_id_owner_id_fkey";
            columns: ["document_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "documents";
            referencedColumns: ["id", "owner_id"];
          },
        ];
      };
      documents: {
        Row: {
          active_version_id: string | null;
          created_at: string;
          folder_id: string | null;
          id: string;
          is_sample: boolean;
          owner_id: string;
          source_kind: string;
          source_url: string | null;
          status: string;
          title: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          active_version_id?: string | null;
          created_at?: string;
          folder_id?: string | null;
          id?: string;
          is_sample?: boolean;
          owner_id: string;
          source_kind?: string;
          source_url?: string | null;
          status?: string;
          title: string;
          updated_at?: string;
        };
        Update: {
          active_version_id?: string | null;
          created_at?: string;
          folder_id?: string | null;
          id?: string;
          is_sample?: boolean;
          owner_id?: string;
          source_kind?: string;
          source_url?: string | null;
          status?: string;
          title?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "documents_active_version_fk";
            columns: ["active_version_id"];
            isOneToOne: false;
            referencedRelation: "document_versions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "documents_folder_fk";
            columns: ["folder_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "folders";
            referencedColumns: ["id", "owner_id"];
          },
        ];
      };
      folders: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          owner_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          owner_id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          owner_id?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      heartbeats: {
        Row: {
          at: string;
          id: number;
        };
        ComputedFields: never;
        Insert: {
          at?: string;
          id?: number;
        };
        Update: {
          at?: string;
          id?: number;
        };
        Relationships: [];
      };
      jobs: {
        Row: {
          attempts: number;
          created_at: string;
          cursor: NonNullable<Json>;
          document_id: string | null;
          finished_at: string | null;
          id: string;
          idempotency_key: string | null;
          kind: string;
          last_error_code: string | null;
          lease_token: string | null;
          lease_until: string | null;
          max_attempts: number;
          owner_id: string | null;
          run_after: string;
          slices: number;
          state: string;
          step: string | null;
          updated_at: string;
          version_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          created_at?: string;
          cursor?: NonNullable<Json>;
          document_id?: string | null;
          finished_at?: string | null;
          id?: string;
          idempotency_key?: string | null;
          kind: string;
          last_error_code?: string | null;
          lease_token?: string | null;
          lease_until?: string | null;
          max_attempts?: number;
          owner_id?: string | null;
          run_after?: string;
          slices?: number;
          state?: string;
          step?: string | null;
          updated_at?: string;
          version_id?: string | null;
        };
        Update: {
          attempts?: number;
          created_at?: string;
          cursor?: NonNullable<Json>;
          document_id?: string | null;
          finished_at?: string | null;
          id?: string;
          idempotency_key?: string | null;
          kind?: string;
          last_error_code?: string | null;
          lease_token?: string | null;
          lease_until?: string | null;
          max_attempts?: number;
          owner_id?: string | null;
          run_after?: string;
          slices?: number;
          state?: string;
          step?: string | null;
          updated_at?: string;
          version_id?: string | null;
        };
        Relationships: [];
      };
      message_sources: {
        Row: {
          chunk_id: string | null;
          document_id: string;
          id: number;
          message_id: string;
          owner_id: string;
          version_id: string;
        };
        ComputedFields: never;
        Insert: {
          chunk_id?: string | null;
          document_id: string;
          id?: never;
          message_id: string;
          owner_id: string;
          version_id: string;
        };
        Update: {
          chunk_id?: string | null;
          document_id?: string;
          id?: never;
          message_id?: string;
          owner_id?: string;
          version_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "message_sources_message_id_fkey";
            columns: ["message_id"];
            isOneToOne: false;
            referencedRelation: "messages";
            referencedColumns: ["id"];
          },
        ];
      };
      messages: {
        Row: {
          abstention: Json | null;
          answer: Json | null;
          conversation_id: string;
          created_at: string;
          id: string;
          owner_id: string;
          question: string;
          run_record: NonNullable<Json>;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          abstention?: Json | null;
          answer?: Json | null;
          conversation_id: string;
          created_at?: string;
          id?: string;
          owner_id: string;
          question: string;
          run_record?: NonNullable<Json>;
          status: string;
        };
        Update: {
          abstention?: Json | null;
          answer?: Json | null;
          conversation_id?: string;
          created_at?: string;
          id?: string;
          owner_id?: string;
          question?: string;
          run_record?: NonNullable<Json>;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_owner_id_fkey";
            columns: ["conversation_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["id", "owner_id"];
          },
        ];
      };
      model_usage: {
        Row: {
          cost_usd: number;
          created_at: string;
          day: string;
          document_ids: string[];
          http_status: number | null;
          id: number;
          input_tokens: number | null;
          job_id: string | null;
          latency_ms: number | null;
          limit_source: string | null;
          model: string;
          model_requested: string;
          outcome: string;
          output_tokens: number | null;
          privacy: string | null;
          provider: string;
          reasoning_tokens: number | null;
          role: string;
          run_id: string | null;
          slot: string;
          upstream: string | null;
        };
        ComputedFields: never;
        Insert: {
          cost_usd?: number;
          created_at?: string;
          day?: string;
          document_ids?: string[];
          http_status?: number | null;
          id?: never;
          input_tokens?: number | null;
          job_id?: string | null;
          latency_ms?: number | null;
          limit_source?: string | null;
          model: string;
          model_requested: string;
          outcome: string;
          output_tokens?: number | null;
          privacy?: string | null;
          provider: string;
          reasoning_tokens?: number | null;
          role: string;
          run_id?: string | null;
          slot: string;
          upstream?: string | null;
        };
        Update: {
          cost_usd?: number;
          created_at?: string;
          day?: string;
          document_ids?: string[];
          http_status?: number | null;
          id?: never;
          input_tokens?: number | null;
          job_id?: string | null;
          latency_ms?: number | null;
          limit_source?: string | null;
          model?: string;
          model_requested?: string;
          outcome?: string;
          output_tokens?: number | null;
          privacy?: string | null;
          provider?: string;
          reasoning_tokens?: number | null;
          role?: string;
          run_id?: string | null;
          slot?: string;
          upstream?: string | null;
        };
        Relationships: [];
      };
      pages: {
        Row: {
          char_count: number;
          document_id: string;
          height: number;
          kind: string;
          lines: Json | null;
          owner_id: string;
          page_no: number;
          rotation: number;
          table_confidence: number | null;
          version_id: string;
          width: number;
        };
        ComputedFields: never;
        Insert: {
          char_count?: number;
          document_id: string;
          height: number;
          kind: string;
          lines?: Json | null;
          owner_id: string;
          page_no: number;
          rotation?: number;
          table_confidence?: number | null;
          version_id: string;
          width: number;
        };
        Update: {
          char_count?: number;
          document_id?: string;
          height?: number;
          kind?: string;
          lines?: Json | null;
          owner_id?: string;
          page_no?: number;
          rotation?: number;
          table_confidence?: number | null;
          version_id?: string;
          width?: number;
        };
        Relationships: [
          {
            foreignKeyName: "pages_version_id_document_id_owner_id_fkey";
            columns: ["version_id", "document_id", "owner_id"];
            isOneToOne: false;
            referencedRelation: "document_versions";
            referencedColumns: ["id", "document_id", "owner_id"];
          },
        ];
      };
      profiles: {
        Row: {
          age_confirmed_at: string | null;
          allow_free_fallback: boolean;
          allow_gemini_free: boolean;
          created_at: string;
          free_fallback_consent_at: string | null;
          free_fallback_consent_version: string | null;
          gemini_consent_at: string | null;
          gemini_consent_version: string | null;
          id: string;
          is_guest: boolean;
          last_seen_at: string;
        };
        ComputedFields: never;
        Insert: {
          age_confirmed_at?: string | null;
          allow_free_fallback?: boolean;
          allow_gemini_free?: boolean;
          created_at?: string;
          free_fallback_consent_at?: string | null;
          free_fallback_consent_version?: string | null;
          gemini_consent_at?: string | null;
          gemini_consent_version?: string | null;
          id: string;
          is_guest?: boolean;
          last_seen_at?: string;
        };
        Update: {
          age_confirmed_at?: string | null;
          allow_free_fallback?: boolean;
          allow_gemini_free?: boolean;
          created_at?: string;
          free_fallback_consent_at?: string | null;
          free_fallback_consent_version?: string | null;
          gemini_consent_at?: string | null;
          gemini_consent_version?: string | null;
          id?: string;
          is_guest?: boolean;
          last_seen_at?: string;
        };
        Relationships: [];
      };
      provider_circuits: {
        Row: {
          consecutive_failures: number;
          open_until: string | null;
          reason: string | null;
          scope: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          consecutive_failures?: number;
          open_until?: string | null;
          reason?: string | null;
          scope: string;
          updated_at?: string;
        };
        Update: {
          consecutive_failures?: number;
          open_until?: string | null;
          reason?: string | null;
          scope?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      provider_quota: {
        Row: {
          day_key: string;
          requests: number;
          scope: string;
          tokens: number;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          day_key: string;
          requests?: number;
          scope: string;
          tokens?: number;
          updated_at?: string;
        };
        Update: {
          day_key?: string;
          requests?: number;
          scope?: string;
          tokens?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      rate_limits: {
        Row: {
          bucket: string;
          count: number;
          window_start: string;
        };
        ComputedFields: never;
        Insert: {
          bucket: string;
          count?: number;
          window_start: string;
        };
        Update: {
          bucket?: string;
          count?: number;
          window_start?: string;
        };
        Relationships: [];
      };
      usage_daily: {
        Row: {
          briefs: number;
          day: string;
          free_answers: number;
          owner_id: string;
          pages_ingested: number;
          paid_questions: number;
          questions: number;
        };
        ComputedFields: never;
        Insert: {
          briefs?: number;
          day: string;
          free_answers?: number;
          owner_id: string;
          pages_ingested?: number;
          paid_questions?: number;
          questions?: number;
        };
        Update: {
          briefs?: number;
          day?: string;
          free_answers?: number;
          owner_id?: string;
          pages_ingested?: number;
          paid_questions?: number;
          questions?: number;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      claim_job: {
        Args: { p_lane: string; p_lease_seconds?: number };
        Returns: {
          attempts: number;
          created_at: string;
          cursor: NonNullable<Json>;
          document_id: string | null;
          finished_at: string | null;
          id: string;
          idempotency_key: string | null;
          kind: string;
          last_error_code: string | null;
          lease_token: string | null;
          lease_until: string | null;
          max_attempts: number;
          owner_id: string | null;
          run_after: string;
          slices: number;
          state: string;
          step: string | null;
          updated_at: string;
          version_id: string | null;
        }[];
        SetofOptions: {
          from: "*";
          to: "jobs";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      complete_job: { Args: { p_job_id: string; p_lease_token: string }; Returns: boolean };
      consume_question: { Args: { p_limit: number; p_owner_id: string }; Returns: number };
      consume_rate_limit: {
        Args: { p_bucket: string; p_limit: number; p_window_seconds: number };
        Returns: {
          allowed: boolean;
          remaining: number;
          reset_at: string;
        }[];
      };
      consume_usage: {
        Args: { p_amount: number; p_limit: number; p_metric: string; p_owner_id: string };
        Returns: number;
      };
      daily_spend: { Args: { p_provider: string }; Returns: number };
      fail_exhausted_jobs: { Args: Record<PropertyKey, never>; Returns: number };
      kick_job_runner: { Args: Record<PropertyKey, never>; Returns: undefined };
      match_passages: {
        Args: {
          doc_ids?: string[];
          keyword_query: string;
          match_count?: number;
          p_embedding_model?: string;
          query_embedding: unknown;
        };
        Returns: {
          chunk_id: string;
          content: string;
          context: string;
          document_id: string;
          document_title: string;
          heading_path: string[];
          kind: string;
          layout: Json;
          ordinal: number;
          page_end: number;
          page_no: number;
          score: number;
          table_confidence: number;
          token_count: number;
          version_id: string;
          version_no: number;
        }[];
      };
      park_job: {
        Args: { p_job_id: string; p_lease_token: string; p_reason: string; p_until: string };
        Returns: boolean;
      };
      project_usage: {
        Args: Record<PropertyKey, never>;
        Returns: {
          database_bytes: number;
          storage_bytes: number;
        }[];
      };
      publish_version: { Args: { p_version_id: string }; Returns: string };
      recheck_sources: {
        Args: { p_chunk_ids: string[] };
        Returns: {
          chunk_id: string;
          ok: boolean;
        }[];
      };
      reserve_quota: {
        Args: {
          p_day_key: string;
          p_max_requests: number;
          p_max_tokens: number;
          p_requests: number;
          p_scope: string;
          p_tokens: number;
        };
        Returns: boolean;
      };
      retry_job: {
        Args: { p_error_code: string; p_job_id: string; p_lease_token: string };
        Returns: boolean;
      };
      set_chunk_embeddings: {
        Args: { p_items: Json; p_owner_id: string; p_version_id: string };
        Returns: number;
      };
      start_account_deletion: { Args: { p_owner_id: string }; Returns: string };
      start_document_deletion: {
        Args: { p_document_id: string; p_owner_id: string };
        Returns: string;
      };
      touch_heartbeat: { Args: Record<PropertyKey, never>; Returns: string };
      touch_lease: {
        Args: {
          p_cursor: Json;
          p_job_id: string;
          p_lease_seconds?: number;
          p_lease_token: string;
          p_step: string;
        };
        Returns: boolean;
      };
      yield_job: {
        Args: { p_cursor: Json; p_job_id: string; p_lease_token: string; p_step: string };
        Returns: boolean;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const;
