import { Injectable, computed, inject } from '@angular/core';
import { addDoc, collection, deleteDoc, doc, updateDoc } from 'firebase/firestore';

import { compareText } from '../../domain/text';
import { VacationPlanData, planFromRecord, planToRecord } from '../../domain/vacation-plan';
import { SessionStore } from '../auth/session-store';
import { COLLECTIONS, FIRESTORE } from './firebase';
import { LiveCollection } from './live-collection';

@Injectable({ providedIn: 'root' })
export class VacationPlanRepository {
  private readonly db = inject(FIRESTORE);
  private readonly live = new LiveCollection(
    collection(this.db, COLLECTIONS.vacationPlans),
    planFromRecord,
    inject(SessionStore).isAuthenticated,
  );

  /** Marcações em ordem de ano (mais recente primeiro) e nome, atualizadas em tempo real. */
  readonly plans = computed(() =>
    [...this.live.items()].sort((a, b) => b.year - a.year || compareText(a.name, b.name)),
  );
  readonly status = this.live.status;
  readonly loading = this.live.loading;

  reload(): void {
    this.live.connect();
  }

  /** Já existe marcação deste funcionário no ano (ignorando a que está sendo editada)? */
  exists(registration: string, year: number, ignoreId?: string): boolean {
    const key = registration.trim();
    return this.plans().some(
      (plan) => plan.id !== ignoreId && plan.year === year && plan.registration === key,
    );
  }

  async create(data: VacationPlanData): Promise<string> {
    const ref = await addDoc(collection(this.db, COLLECTIONS.vacationPlans), planToRecord(data));
    return ref.id;
  }

  update(id: string, data: VacationPlanData): Promise<void> {
    return updateDoc(doc(this.db, COLLECTIONS.vacationPlans, id), planToRecord(data));
  }

  remove(id: string): Promise<void> {
    return deleteDoc(doc(this.db, COLLECTIONS.vacationPlans, id));
  }
}
