
export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]

export type Database = {
  
  "public": {
          Tables: {
            "analyses": {
                  Row: {
                    "assigned_at": string,"assigned_by": string,"blind_code": string,"cancelled_at": string | null,"current_version": number,"evaluator_id": string,"finalized_at": string | null,"id": string,"image_id": string,"last_saved_at": string | null,"started_at": string | null,"status": Database["public"]['Enums']["analysis_status"]
                  }
                  ComputedFields: never
                  Insert: {
                    "assigned_at"?: string,"assigned_by": string,"blind_code": string,"cancelled_at"?: string | null,"current_version"?: number,"evaluator_id": string,"finalized_at"?: string | null,"id"?: string,"image_id": string,"last_saved_at"?: string | null,"started_at"?: string | null,"status"?: Database["public"]['Enums']["analysis_status"]
                  }
                  Update: {
                    "assigned_at"?: string,"assigned_by"?: string,"blind_code"?: string,"cancelled_at"?: string | null,"current_version"?: number,"evaluator_id"?: string,"finalized_at"?: string | null,"id"?: string,"image_id"?: string,"last_saved_at"?: string | null,"started_at"?: string | null,"status"?: Database["public"]['Enums']["analysis_status"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "analyses_assigned_by_fkey"
      columns: ["assigned_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "analyses_evaluator_id_fkey"
      columns: ["evaluator_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "analyses_image_id_fkey"
      columns: ["image_id"]
isOneToOne: false
      referencedRelation: "images"
      referencedColumns: ["id"]
    }
                  ]
                },"analysis_inclusion_decisions": {
                  Row: {
                    "analysis_id": string,"decided_at": string,"decided_by": string,"id": string,"include": boolean,"justification": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"decided_at"?: string,"decided_by": string,"id"?: string,"include": boolean,"justification": string
                  }
                  Update: {
                    "analysis_id"?: string,"decided_at"?: string,"decided_by"?: string,"id"?: string,"include"?: boolean,"justification"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "analysis_inclusion_decisions_analysis_id_fkey"
      columns: ["analysis_id"]
isOneToOne: false
      referencedRelation: "analyses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "analysis_inclusion_decisions_analysis_id_fkey"
      columns: ["analysis_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["analysis_id"]
    },{
      foreignKeyName: "analysis_inclusion_decisions_analysis_id_fkey"
      columns: ["analysis_id"]
isOneToOne: false
      referencedRelation: "v_project_analyses"
      referencedColumns: ["analysis_id"]
    },{
      foreignKeyName: "analysis_inclusion_decisions_decided_by_fkey"
      columns: ["decided_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"analysis_versions": {
                  Row: {
                    "analysis_id": string,"author_id": string,"class_counts": NonNullable<Json>,"content_sha256": string,"created_at": string,"device": string,"id": string,"image_version_id": string,"kind": Database["public"]['Enums']["version_kind"],"marks": NonNullable<Json>,"observation": string,"restored_from_version": number | null,"version_number": number
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"author_id": string,"class_counts"?: NonNullable<Json>,"content_sha256": string,"created_at"?: string,"device": string,"id"?: string,"image_version_id": string,"kind": Database["public"]['Enums']["version_kind"],"marks": NonNullable<Json>,"observation"?: string,"restored_from_version"?: number | null,"version_number": number
                  }
                  Update: {
                    "analysis_id"?: string,"author_id"?: string,"class_counts"?: NonNullable<Json>,"content_sha256"?: string,"created_at"?: string,"device"?: string,"id"?: string,"image_version_id"?: string,"kind"?: Database["public"]['Enums']["version_kind"],"marks"?: NonNullable<Json>,"observation"?: string,"restored_from_version"?: number | null,"version_number"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "analysis_versions_analysis_id_fkey"
      columns: ["analysis_id"]
isOneToOne: false
      referencedRelation: "analyses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "analysis_versions_analysis_id_fkey"
      columns: ["analysis_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["analysis_id"]
    },{
      foreignKeyName: "analysis_versions_analysis_id_fkey"
      columns: ["analysis_id"]
isOneToOne: false
      referencedRelation: "v_project_analyses"
      referencedColumns: ["analysis_id"]
    },{
      foreignKeyName: "analysis_versions_author_id_fkey"
      columns: ["author_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "analysis_versions_image_version_id_fkey"
      columns: ["image_version_id"]
isOneToOne: false
      referencedRelation: "image_versions"
      referencedColumns: ["id"]
    }
                  ]
                },"audit_logs": {
                  Row: {
                    "action": string,"batch_id": string | null,"category": Database["public"]['Enums']["audit_category"],"details": NonNullable<Json>,"device": string | null,"entity": string | null,"entity_id": string | null,"hash": string,"id": number,"image_id": string | null,"ip_address": string | null,"occurred_at": string,"prev_hash": string,"project_id": string | null,"user_id": string | null,"user_name": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "action": string,"batch_id"?: string | null,"category": Database["public"]['Enums']["audit_category"],"details"?: NonNullable<Json>,"device"?: string | null,"entity"?: string | null,"entity_id"?: string | null,"hash": string,"id": number,"image_id"?: string | null,"ip_address"?: string | null,"occurred_at"?: string,"prev_hash": string,"project_id"?: string | null,"user_id"?: string | null,"user_name"?: string | null
                  }
                  Update: {
                    "action"?: string,"batch_id"?: string | null,"category"?: Database["public"]['Enums']["audit_category"],"details"?: NonNullable<Json>,"device"?: string | null,"entity"?: string | null,"entity_id"?: string | null,"hash"?: string,"id"?: number,"image_id"?: string | null,"ip_address"?: string | null,"occurred_at"?: string,"prev_hash"?: string,"project_id"?: string | null,"user_id"?: string | null,"user_name"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "audit_logs_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "batches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_logs_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "v_batch_progress"
      referencedColumns: ["batch_id"]
    },{
      foreignKeyName: "audit_logs_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["batch_id"]
    },{
      foreignKeyName: "audit_logs_image_id_fkey"
      columns: ["image_id"]
isOneToOne: false
      referencedRelation: "images"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_logs_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "audit_logs_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["project_id"]
    },{
      foreignKeyName: "audit_logs_user_id_fkey"
      columns: ["user_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"batches": {
                  Row: {
                    "code": string,"created_at": string,"created_by": string | null,"description": string,"drive_folder_id": string | null,"evaluators_per_image": number,"id": string,"name": string,"project_id": string,"request_id": string | null,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"created_at"?: string,"created_by"?: string | null,"description"?: string,"drive_folder_id"?: string | null,"evaluators_per_image"?: number,"id"?: string,"name": string,"project_id": string,"request_id"?: string | null,"updated_at"?: string
                  }
                  Update: {
                    "code"?: string,"created_at"?: string,"created_by"?: string | null,"description"?: string,"drive_folder_id"?: string | null,"evaluators_per_image"?: number,"id"?: string,"name"?: string,"project_id"?: string,"request_id"?: string | null,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "batches_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "batches_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "batches_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["project_id"]
    }
                  ]
                },"consensus_results": {
                  Row: {
                    "adopted_analysis_id": string | null,"adopted_blind_code": string | null,"adopted_version_id": string | null,"class_counts": NonNullable<Json>,"consensus_marks": Json | null,"content_sha256": string,"device": string,"frozen_at": string,"id": string,"image_id": string,"justification": string,"kind": Database["public"]['Enums']["validation_kind"],"validator_id": string
                  }
                  ComputedFields: never
                  Insert: {
                    "adopted_analysis_id"?: string | null,"adopted_blind_code"?: string | null,"adopted_version_id"?: string | null,"class_counts"?: NonNullable<Json>,"consensus_marks"?: Json | null,"content_sha256": string,"device": string,"frozen_at"?: string,"id"?: string,"image_id": string,"justification": string,"kind": Database["public"]['Enums']["validation_kind"],"validator_id": string
                  }
                  Update: {
                    "adopted_analysis_id"?: string | null,"adopted_blind_code"?: string | null,"adopted_version_id"?: string | null,"class_counts"?: NonNullable<Json>,"consensus_marks"?: Json | null,"content_sha256"?: string,"device"?: string,"frozen_at"?: string,"id"?: string,"image_id"?: string,"justification"?: string,"kind"?: Database["public"]['Enums']["validation_kind"],"validator_id"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "consensus_results_adopted_analysis_id_fkey"
      columns: ["adopted_analysis_id"]
isOneToOne: false
      referencedRelation: "analyses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "consensus_results_adopted_analysis_id_fkey"
      columns: ["adopted_analysis_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["analysis_id"]
    },{
      foreignKeyName: "consensus_results_adopted_analysis_id_fkey"
      columns: ["adopted_analysis_id"]
isOneToOne: false
      referencedRelation: "v_project_analyses"
      referencedColumns: ["analysis_id"]
    },{
      foreignKeyName: "consensus_results_adopted_version_id_fkey"
      columns: ["adopted_version_id"]
isOneToOne: false
      referencedRelation: "analysis_versions"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "consensus_results_image_id_fkey"
      columns: ["image_id"]
isOneToOne: true
      referencedRelation: "images"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "consensus_results_validator_id_fkey"
      columns: ["validator_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"image_versions": {
                  Row: {
                    "height_px": number,"id": string,"image_id": string,"metadata_sanitized": boolean,"mime_type": string,"pre_annotation": Json | null,"pre_annotation_at": string | null,"preview_storage_key": string | null,"sha256": string,"size_bytes": number,"storage_key": string,"uploaded_at": string,"uploaded_by": string,"version_number": number,"width_px": number
                  }
                  ComputedFields: never
                  Insert: {
                    "height_px": number,"id"?: string,"image_id": string,"metadata_sanitized"?: boolean,"mime_type": string,"pre_annotation"?: Json | null,"pre_annotation_at"?: string | null,"preview_storage_key"?: string | null,"sha256": string,"size_bytes": number,"storage_key": string,"uploaded_at"?: string,"uploaded_by": string,"version_number"?: number,"width_px": number
                  }
                  Update: {
                    "height_px"?: number,"id"?: string,"image_id"?: string,"metadata_sanitized"?: boolean,"mime_type"?: string,"pre_annotation"?: Json | null,"pre_annotation_at"?: string | null,"preview_storage_key"?: string | null,"sha256"?: string,"size_bytes"?: number,"storage_key"?: string,"uploaded_at"?: string,"uploaded_by"?: string,"version_number"?: number,"width_px"?: number
                  }
                  Relationships: [
                    {
      foreignKeyName: "image_versions_image_id_fkey"
      columns: ["image_id"]
isOneToOne: false
      referencedRelation: "images"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "image_versions_uploaded_by_fkey"
      columns: ["uploaded_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"images": {
                  Row: {
                    "batch_id": string,"code": string,"created_at": string,"id": string,"optical_magnification": string | null,"organ": string | null,"project_id": string,"sequence_number": number,"status": Database["public"]['Enums']["image_status"],"status_changed_at": string,"uploaded_by": string,"withdraw_reason": string | null,"withdrawn_at": string | null,"withdrawn_by": string | null
                  }
                  ComputedFields: never
                  Insert: {
                    "batch_id": string,"code": string,"created_at"?: string,"id"?: string,"optical_magnification"?: string | null,"organ"?: string | null,"project_id": string,"sequence_number": number,"status"?: Database["public"]['Enums']["image_status"],"status_changed_at"?: string,"uploaded_by": string,"withdraw_reason"?: string | null,"withdrawn_at"?: string | null,"withdrawn_by"?: string | null
                  }
                  Update: {
                    "batch_id"?: string,"code"?: string,"created_at"?: string,"id"?: string,"optical_magnification"?: string | null,"organ"?: string | null,"project_id"?: string,"sequence_number"?: number,"status"?: Database["public"]['Enums']["image_status"],"status_changed_at"?: string,"uploaded_by"?: string,"withdraw_reason"?: string | null,"withdrawn_at"?: string | null,"withdrawn_by"?: string | null
                  }
                  Relationships: [
                    {
      foreignKeyName: "images_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "batches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "images_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "v_batch_progress"
      referencedColumns: ["batch_id"]
    },{
      foreignKeyName: "images_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["batch_id"]
    },{
      foreignKeyName: "images_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "images_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["project_id"]
    },{
      foreignKeyName: "images_uploaded_by_fkey"
      columns: ["uploaded_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "images_withdrawn_by_fkey"
      columns: ["withdrawn_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"labels": {
                  Row: {
                    "color": string,"created_at": string,"id": string,"is_active": boolean,"key": string,"name": string,"project_id": string,"sort_order": number,"symbol": Database["public"]['Enums']["label_symbol"]
                  }
                  ComputedFields: never
                  Insert: {
                    "color": string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"key": string,"name": string,"project_id": string,"sort_order"?: number,"symbol": Database["public"]['Enums']["label_symbol"]
                  }
                  Update: {
                    "color"?: string,"created_at"?: string,"id"?: string,"is_active"?: boolean,"key"?: string,"name"?: string,"project_id"?: string,"sort_order"?: number,"symbol"?: Database["public"]['Enums']["label_symbol"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "labels_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "labels_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["project_id"]
    }
                  ]
                },"profiles": {
                  Row: {
                    "anonymized_at": string | null,"avatar_url": string | null,"created_at": string,"created_by": string | null,"deactivated_at": string | null,"deactivated_by": string | null,"email": string,"id": string,"institution": string | null,"is_active": boolean,"last_login_at": string | null,"must_change_password": boolean,"name": string,"roles": (Database["public"]['Enums']["app_role"])[],"self_signup": boolean,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "anonymized_at"?: string | null,"avatar_url"?: string | null,"created_at"?: string,"created_by"?: string | null,"deactivated_at"?: string | null,"deactivated_by"?: string | null,"email": string,"id": string,"institution"?: string | null,"is_active"?: boolean,"last_login_at"?: string | null,"must_change_password"?: boolean,"name": string,"roles"?: (Database["public"]['Enums']["app_role"])[],"self_signup"?: boolean,"updated_at"?: string
                  }
                  Update: {
                    "anonymized_at"?: string | null,"avatar_url"?: string | null,"created_at"?: string,"created_by"?: string | null,"deactivated_at"?: string | null,"deactivated_by"?: string | null,"email"?: string,"id"?: string,"institution"?: string | null,"is_active"?: boolean,"last_login_at"?: string | null,"must_change_password"?: boolean,"name"?: string,"roles"?: (Database["public"]['Enums']["app_role"])[],"self_signup"?: boolean,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "profiles_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "profiles_deactivated_by_fkey"
      columns: ["deactivated_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"project_members": {
                  Row: {
                    "added_at": string,"added_by": string | null,"id": string,"profile_id": string,"project_id": string,"removed_at": string | null,"removed_by": string | null,"role": Database["public"]['Enums']["app_role"]
                  }
                  ComputedFields: never
                  Insert: {
                    "added_at"?: string,"added_by"?: string | null,"id"?: string,"profile_id": string,"project_id": string,"removed_at"?: string | null,"removed_by"?: string | null,"role": Database["public"]['Enums']["app_role"]
                  }
                  Update: {
                    "added_at"?: string,"added_by"?: string | null,"id"?: string,"profile_id"?: string,"project_id"?: string,"removed_at"?: string | null,"removed_by"?: string | null,"role"?: Database["public"]['Enums']["app_role"]
                  }
                  Relationships: [
                    {
      foreignKeyName: "project_members_added_by_fkey"
      columns: ["added_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "project_members_profile_id_fkey"
      columns: ["profile_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "project_members_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "project_members_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["project_id"]
    },{
      foreignKeyName: "project_members_removed_by_fkey"
      columns: ["removed_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"projects": {
                  Row: {
                    "code": string,"created_at": string,"created_by": string | null,"description": string,"id": string,"manager_id": string,"name": string,"request_id": string | null,"status": Database["public"]['Enums']["project_status"],"storage": string,"updated_at": string
                  }
                  ComputedFields: never
                  Insert: {
                    "code": string,"created_at"?: string,"created_by"?: string | null,"description"?: string,"id"?: string,"manager_id": string,"name": string,"request_id"?: string | null,"status"?: Database["public"]['Enums']["project_status"],"storage"?: string,"updated_at"?: string
                  }
                  Update: {
                    "code"?: string,"created_at"?: string,"created_by"?: string | null,"description"?: string,"id"?: string,"manager_id"?: string,"name"?: string,"request_id"?: string | null,"status"?: Database["public"]['Enums']["project_status"],"storage"?: string,"updated_at"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "projects_created_by_fkey"
      columns: ["created_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "projects_manager_id_fkey"
      columns: ["manager_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                },"reevaluation_requests": {
                  Row: {
                    "analysis_id": string,"decided_at": string | null,"decided_by": string | null,"decision_note": string | null,"id": string,"reason": string,"reopened_version": number | null,"requested_at": string,"requested_by": string,"status": string
                  }
                  ComputedFields: never
                  Insert: {
                    "analysis_id": string,"decided_at"?: string | null,"decided_by"?: string | null,"decision_note"?: string | null,"id"?: string,"reason": string,"reopened_version"?: number | null,"requested_at"?: string,"requested_by": string,"status"?: string
                  }
                  Update: {
                    "analysis_id"?: string,"decided_at"?: string | null,"decided_by"?: string | null,"decision_note"?: string | null,"id"?: string,"reason"?: string,"reopened_version"?: number | null,"requested_at"?: string,"requested_by"?: string,"status"?: string
                  }
                  Relationships: [
                    {
      foreignKeyName: "reevaluation_requests_analysis_id_fkey"
      columns: ["analysis_id"]
isOneToOne: false
      referencedRelation: "analyses"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reevaluation_requests_analysis_id_fkey"
      columns: ["analysis_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["analysis_id"]
    },{
      foreignKeyName: "reevaluation_requests_analysis_id_fkey"
      columns: ["analysis_id"]
isOneToOne: false
      referencedRelation: "v_project_analyses"
      referencedColumns: ["analysis_id"]
    },{
      foreignKeyName: "reevaluation_requests_decided_by_fkey"
      columns: ["decided_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "reevaluation_requests_requested_by_fkey"
      columns: ["requested_by"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    }
                  ]
                }
          }
          Views: {
            "v_batch_progress": {
                  Row: {
                    "awaiting_images": number | null,"batch_id": string,"code": string,"completed_images": number | null,"created_at": string,"description": string,"evaluators_per_image": number,"finalized_analyses": number | null,"images_count": number | null,"in_progress_analyses": number | null,"name": string,"pending_analyses": number | null,"project_id": string,"ready_images": number | null,"unassigned_images": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "batches_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "batches_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["project_id"]
    }
                  ]
                },"v_evaluator_progress": {
                  Row: {
                    "batch_id": string,"evaluator_id": string,"evaluator_name": string | null,"finalized": number | null,"in_progress": number | null,"last_activity_at": string | null,"pending": number | null,"project_id": string,"total": number | null
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "analyses_evaluator_id_fkey"
      columns: ["evaluator_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "images_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "batches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "images_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "v_batch_progress"
      referencedColumns: ["batch_id"]
    },{
      foreignKeyName: "images_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["batch_id"]
    },{
      foreignKeyName: "images_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "images_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["project_id"]
    }
                  ]
                },"v_my_analyses": {
                  Row: {
                    "analysis_id": string,"assigned_at": string,"batch_code": string,"batch_id": string,"batch_name": string,"blind_code": string,"class_counts": Json | null,"current_version": number,"finalized_at": string | null,"image_code": string,"image_id": string,"last_saved_at": string | null,"optical_magnification": string | null,"organ": string | null,"project_id": string,"project_name": string,"reevaluated": boolean | null,"started_at": string | null,"status": Database["public"]['Enums']["analysis_status"]
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "analyses_image_id_fkey"
      columns: ["image_id"]
isOneToOne: false
      referencedRelation: "images"
      referencedColumns: ["id"]
    }
                  ]
                },"v_project_analyses": {
                  Row: {
                    "analysis_id": string,"assigned_at": string,"batch_id": string,"blind_code": string,"class_counts": Json | null,"content_sha256": string | null,"current_version": number,"evaluator_id": string,"finalized_at": string | null,"image_code": string,"image_id": string,"last_saved_at": string | null,"marks": Json | null,"observation": string | null,"project_id": string,"reevaluated": boolean | null,"status": Database["public"]['Enums']["analysis_status"]
                  }
                  ComputedFields: never
                  Relationships: [
                    {
      foreignKeyName: "analyses_evaluator_id_fkey"
      columns: ["evaluator_id"]
isOneToOne: false
      referencedRelation: "profiles"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "analyses_image_id_fkey"
      columns: ["image_id"]
isOneToOne: false
      referencedRelation: "images"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "images_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "batches"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "images_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "v_batch_progress"
      referencedColumns: ["batch_id"]
    },{
      foreignKeyName: "images_batch_id_fkey"
      columns: ["batch_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["batch_id"]
    },{
      foreignKeyName: "images_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "projects"
      referencedColumns: ["id"]
    },{
      foreignKeyName: "images_project_id_fkey"
      columns: ["project_id"]
isOneToOne: false
      referencedRelation: "v_my_analyses"
      referencedColumns: ["project_id"]
    }
                  ]
                }
          }
          Functions: {
            "add_project_member":
{ Args: { "p_device"?: string,"p_profile_id": string,"p_project_id": string,"p_role": Database["public"]['Enums']["app_role"] }; Returns: Json
                           },
"add_project_member_by_email":
{ Args: { "p_device"?: string,"p_email": string,"p_project_id": string,"p_role": Database["public"]['Enums']["app_role"] }; Returns: Json
                           },
"admin_anonymize_user":
{ Args: { "p_admin": string,"p_device"?: string,"p_user_id": string }; Returns: Json
                           },
"admin_purge_image":
{ Args: { "p_admin": string,"p_device"?: string,"p_image_id": string }; Returns: Json
                           },
"admin_update_user":
{ Args: { "p_institution"?: string,"p_is_active"?: boolean,"p_name"?: string,"p_roles"?: (Database["public"]['Enums']["app_role"])[],"p_user_id": string }; Returns: Json
                           },
"assign_evaluators":
{ Args: { "p_device"?: string,"p_evaluator_ids": (string)[],"p_image_ids": (string)[] }; Returns: Json
                           },
"assign_evaluators_to_batch":
{ Args: { "p_batch_id": string,"p_device"?: string,"p_evaluator_ids": (string)[] }; Returns: Json
                           },
"count_login_failures":
{ Args: { "p_email": string }; Returns: Json
                           },
"count_recent_signups":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"create_drive_batch":
{ Args: { "p_evaluators_per_image"?: number,"p_folder_id": string,"p_name": string,"p_project_id": string,"p_request_id"?: string }; Returns: Json
                           },
"create_drive_project":
{ Args: { "p_description"?: string,"p_name": string,"p_request_id"?: string }; Returns: Json
                           },
"decide_reevaluation":
{ Args: { "p_approve": boolean,"p_device"?: string,"p_note"?: string,"p_request_id": string }; Returns: Json
                           },
"discard_analysis_draft":
{ Args: { "p_analysis_id": string }; Returns: Json
                           },
"export_my_data":
{ Args: { "p_device"?: string }; Returns: Json
                           },
"finalize_analysis":
{ Args: { "p_analysis_id": string,"p_base_version": number,"p_device"?: string,"p_marks": Json,"p_observation"?: string }; Returns: Json
                           },
"get_analysis_draft":
{ Args: { "p_analysis_id": string }; Returns: Json
                           },
"get_comparison":
{ Args: { "p_device"?: string,"p_image_id": string }; Returns: Json
                           },
"issue_two_factor_code":
{ Args: { "p_session_id": string,"p_user_id": string }; Returns: string
                           },
"log_auth_failure":
{ Args: { "p_device"?: string,"p_email": string,"p_reason"?: string }; Returns: undefined
                           },
"log_event":
{ Args: { "p_action": string,"p_batch_id"?: string,"p_category"?: Database["public"]['Enums']["audit_category"],"p_details"?: Json,"p_device"?: string,"p_image_id"?: string,"p_project_id"?: string }; Returns: number
                           },
"log_signup":
{ Args: { "p_device"?: string,"p_user_id": string }; Returns: undefined
                           },
"log_upload_rejected":
{ Args: { "p_batch_id": string,"p_device"?: string,"p_reason": string,"p_sha256": string,"p_user_id": string }; Returns: undefined
                           },
"my_session":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"open_analysis":
{ Args: { "p_analysis_id": string,"p_device"?: string }; Returns: Json
                           },
"register_drive_image":
{ Args: { "p_batch_id": string,"p_device"?: string,"p_file_id": string,"p_height_px": number,"p_mime_type": string,"p_sha256": string,"p_size_bytes": number,"p_user_id": string,"p_width_px": number }; Returns: Json
                           },
"register_image":
{ Args: { "p_batch_id": string,"p_device"?: string,"p_height_px": number,"p_metadata_sanitized"?: boolean,"p_mime_type": string,"p_optical_magnification"?: string,"p_organ"?: string,"p_preview_storage_key"?: string,"p_sha256": string,"p_size_bytes": number,"p_storage_key": string,"p_width_px": number }; Returns: Json
                           },
"register_login":
{ Args: { "p_device"?: string }; Returns: Json
                           },
"register_verified_image":
{ Args: { "p_batch_id": string,"p_device"?: string,"p_height_px": number,"p_mime_type": string,"p_optical_magnification"?: string,"p_organ"?: string,"p_sha256": string,"p_size_bytes": number,"p_storage_key": string,"p_user_id": string,"p_width_px": number }; Returns: Json
                           },
"remove_project_member":
{ Args: { "p_device"?: string,"p_profile_id": string,"p_project_id": string,"p_role": Database["public"]['Enums']["app_role"] }; Returns: Json
                           },
"removed_member_analyses":
{ Args: { "p_project_id": string }; Returns: {
              "analysis_id": string,"blind_code": string,"counts": boolean,"decided_at": string,"evaluator_id": string,"evaluator_name": string,"finalized_at": string,"image_code": string,"image_id": string,"image_status": Database["public"]['Enums']["image_status"],"last_justification": string
            }[]
                           },
"request_reevaluation":
{ Args: { "p_analysis_id": string,"p_device"?: string,"p_reason": string }; Returns: Json
                           },
"restore_analysis_version":
{ Args: { "p_analysis_id": string,"p_base_version": number,"p_device"?: string,"p_version_number": number }; Returns: Json
                           },
"save_analysis_draft":
{ Args: { "p_analysis_id": string,"p_base_version": number,"p_device"?: string,"p_marks": Json,"p_observation"?: string }; Returns: Json
                           },
"save_analysis_version":
{ Args: { "p_analysis_id": string,"p_base_version": number,"p_device"?: string,"p_kind"?: Database["public"]['Enums']["version_kind"],"p_marks": Json,"p_observation"?: string }; Returns: Json
                           },
"set_analysis_inclusion":
{ Args: { "p_analysis_id": string,"p_device"?: string,"p_include": boolean,"p_justification": string }; Returns: Json
                           },
"set_pre_annotation":
{ Args: { "p_device"?: string,"p_image_version_id": string,"p_marks": Json }; Returns: Json
                           },
"storage_used_bytes":
{ Args: Record<PropertyKey, never>; Returns: number
                           },
"submit_validation":
{ Args: { "p_adopted_blind_code"?: string,"p_consensus_marks"?: Json,"p_device"?: string,"p_image_id": string,"p_justification": string,"p_kind": Database["public"]['Enums']["validation_kind"] }; Returns: Json
                           },
"team_candidates":
{ Args: Record<PropertyKey, never>; Returns: {
              "email": string,"id": string,"name": string,"roles": (Database["public"]['Enums']["app_role"])[]
            }[]
                           },
"update_image_metadata":
{ Args: { "p_device"?: string,"p_image_id": string,"p_optical_magnification": string,"p_organ": string }; Returns: Json
                           },
"validation_queue":
{ Args: { "p_include_validated"?: boolean }; Returns: {
              "batch_id": string,"batch_name": string,"evaluators_per_image": number,"finalized_count": number,"height_px": number,"image_code": string,"image_id": string,"image_version_id": string,"optical_magnification": string,"organ": string,"project_id": string,"project_name": string,"ready_since": string,"status": Database["public"]['Enums']["image_status"],"width_px": number
            }[]
                           },
"verify_audit_chain":
{ Args: Record<PropertyKey, never>; Returns: Json
                           },
"verify_two_factor_code":
{ Args: { "p_code": string,"p_device"?: string }; Returns: Json
                           },
"withdraw_image":
{ Args: { "p_device"?: string,"p_image_id": string,"p_reason": string }; Returns: Json
                           }
          }
          Enums: {
            "analysis_status": "pendente"|"em_andamento"|"finalizada","app_role": "admin"|"gestor"|"avaliador"|"validador","audit_category": "auth"|"annotation"|"validation"|"batch"|"user_management"|"security"|"export","image_status": "nao_atribuida"|"aguardando_analises"|"pronta_para_validacao"|"validada"|"concluida","label_symbol": "circulo"|"anel"|"quadrado"|"triangulo"|"losango","project_status": "ativo"|"pausado"|"concluido","validation_kind": "escolha"|"consenso","version_kind": "autosave"|"manual"|"finalizacao"|"restauracao"|"reabertura"
          }
          CompositeTypes: {
            [_ in never]: never
          }
        }
}

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
    ? R
    : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Insert: infer I
    }
    ? I
    : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
      Update: infer U
    }
    ? U
    : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  "public": {
          Enums: {
            "analysis_status": ["pendente", "em_andamento", "finalizada"],"app_role": ["admin", "gestor", "avaliador", "validador"],"audit_category": ["auth", "annotation", "validation", "batch", "user_management", "security", "export"],"image_status": ["nao_atribuida", "aguardando_analises", "pronta_para_validacao", "validada", "concluida"],"label_symbol": ["circulo", "anel", "quadrado", "triangulo", "losango"],"project_status": ["ativo", "pausado", "concluido"],"validation_kind": ["escolha", "consenso"],"version_kind": ["autosave", "manual", "finalizacao", "restauracao", "reabertura"]
          }
        }
} as const
