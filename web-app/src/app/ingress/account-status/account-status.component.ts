import { Component, input, output, computed } from '@angular/core';
import { MatButtonModule } from '@angular/material/button'

interface StatusDisplay {
  icon: string,
  title: string
  message: string
}

const STATUS_DISPLAY: Record<'active' | 'inactive' | 'disabled', StatusDisplay> = {
  active: {
    icon: 'check_circle',
    title: 'Account Created',
    message: 'Your account has been successfully created.',
  },
  inactive: {
    icon: 'preliminary',
    title: 'Account Pending',
    message: 'Your account has been successfully created. A Mage administrator will need to activate your account before you can log in.',
  },
  disabled: {
    icon: 'block',
    title: 'Account Disabled',
    message: 'Your account has been disabled. Please contact a Mage administrator for assistance.',
  }
}

@Component({
    selector: 'account-status',
    templateUrl: './account-status.component.html',
    styleUrls: ['./account-status.component.scss'],
    imports: [
      MatButtonModule,
    ]
})

export class AccountStatusComponent {
  readonly status = input<'active' | 'inactive' | 'disabled'>();
  readonly complete = output<void>();

  readonly display = computed(() => {
    const status = this.status();
    return status ? STATUS_DISPLAY[status] : undefined
  })
  
  readonly icon = computed(() => this.display()?.icon);
  readonly title = computed(() => this.display()?.title);
  readonly message = computed(() => this.display()?.message);

  onDone(): void {
    this.complete.emit()
  }
}